// Runs the whole listing-to-folder pipeline in a real browser against stand-in pages shaped like the two sites.
// The real sites are not contacted. Needs Playwright, which is only present on the development machine.
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { parseListing } = require("../src/sites");
const { collectListing, appendSummary, toCsv, safeName } = require("../src/collect");
const fixtures = require("./fixtures/make");

(async () => {
  // Links
  assert.deepEqual(parseListing("https://www.etsy.com/in-en/listing/1234567890/digital-planner?ref=shop"), { site: "etsy", label: "Etsy", id: "1234567890", url: "https://www.etsy.com/listing/1234567890" });
  assert.equal(parseListing("https://www.amazon.co.uk/Some-Title/dp/b0abcd1234/ref=sr_1_1").url, "https://www.amazon.co.uk/dp/B0ABCD1234");
  for (const bad of ["https://www.etsy.com/shop/SomeShop", "https://example.com/listing/1", "https://notetsy.com/listing/5", "javascript:alert(1)", ""]) assert.equal(parseListing(bad), null);
  assert.equal(toCsv([["a", 'say "hi", ok'], ["x\ny", 5]]), '﻿a,"say ""hi"", ok"\r\n"x\ny",5\r\n');
  assert.equal(safeName('Plan: "2026" / v2?'), "Plan 2026 v2");

  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    console.log("link and spreadsheet checks passed (browser checks skipped: Playwright isn't installed here)");
    return;
  }

  // A small local website standing in for both sites.
  let checkSolved = false;
  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const server = http.createServer((req, res) => {
    const origin = `http://${req.headers.host}`;
    const u = new URL(req.url, origin);
    const page = (html) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    if (u.pathname === "/etsy/listing") return page(fixtures.etsy(origin));
    if (u.pathname === "/amazon/dp/B0TEST1234") return page(fixtures.amazon(origin));
    if (u.pathname === "/product-reviews/B0TEST1234/") return page(Number(u.searchParams.get("pageNumber")) >= 3 ? fixtures.signin : fixtures.amazonReviews(Number(u.searchParams.get("pageNumber"))));
    if (u.pathname === "/guarded") return page(checkSolved ? fixtures.etsy(origin) : fixtures.check);
    if (u.pathname === "/gone") return page(fixtures.gone);
    if (u.pathname === "/img/il_fullxfull.333_ccc.jpg") return res.writeHead(404).end();
    if (u.pathname.startsWith("/img/")) return res.writeHead(200, { "Content-Type": "image/jpeg" }).end(jpeg);
    if (u.pathname.startsWith("/media/")) return res.writeHead(200, { "Content-Type": "video/mp4" }).end(Buffer.alloc(2048, 7));
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const browser = await playwright.chromium.launch();
  const tab = await browser.newPage();
  const reader = fs.readFileSync(path.join(__dirname, "..", "src", "page-extract.js"), "utf8");
  const asked = [];
  // The same five-call interface the app's browser window provides.
  const page = {
    load: async (url) => {
      await tab.goto(url, { waitUntil: "load" });
    },
    run: async (name, ...args) => {
      if (!(await tab.evaluate(() => !!window.__srv))) await tab.addScriptTag({ content: reader });
      return tab.evaluate(([n, a]) => window.__srv[n](...a), [name, args]);
    },
    html: () => tab.content(),
    fetch: async (url) => {
      const r = await tab.request.get(url);
      return r.ok() ? { bytes: await r.body(), type: r.headers()["content-type"] } : null;
    },
    attention: async (reason) => {
      asked.push(reason);
      if (reason !== "check" || asked.filter((x) => x === "check").length > 1) return false;
      checkSolved = true; // the person completes the check, and the site lets the page through
      await tab.reload({ waitUntil: "load" });
      return true;
    },
  };

  const out = fs.mkdtempSync(path.join(os.tmpdir(), "srv-research-"));
  const opts = { maxReviews: 50, savePage: true, fast: true };
  const stages = [];

  // Etsy-style listing: structured data, full-size pictures, a video, three pages of reviews.
  const etsyLink = { site: "etsy", label: "Etsy", id: "1234567890", url: `${origin}/etsy/listing` };
  const e = await collectListing(page, etsyLink, out, opts, (s) => stages.push(s));
  assert.equal(path.basename(e.dir), "Etsy - Minimal Digital Planner 2026 Hyperlinked PDF (1234567890)");
  assert.deepEqual(fs.readdirSync(e.dir).sort(), ["images", "listing.json", "listing.md", "page.html", "reviews.csv", "videos"]);
  assert.deepEqual(fs.readdirSync(path.join(e.dir, "images")).sort(), ["image-01.jpg", "image-02.jpg"], "two pictures saved; the third failed to download");
  assert.deepEqual(fs.readdirSync(path.join(e.dir, "videos")), ["video-01.mp4"]);
  const ej = JSON.parse(fs.readFileSync(path.join(e.dir, "listing.json"), "utf8"));
  assert.deepEqual([ej.title, ej.shop, ej.price, ej.currency, ej.priceShown, ej.rating, ej.reviewCount], ["Minimal Digital Planner 2026: Hyperlinked PDF", "PaperNorthStudio", "4.50 – 9.00", "USD", "$4.50+", 4.8, 312]);
  assert.ok(ej.description.includes("12 monthly tabs") && ej.details.includes("Digital download") && ej.tags.includes("goodnotes"));
  assert.ok(ej.images.every((i) => i.url.includes("/il_fullxfull.")), "pictures are requested at full size");
  assert.equal(ej.reviews.length, 12, "all three pages of reviews were read");
  assert.deepEqual([ej.reviews[0].rating, ej.reviews[2].rating, ej.reviews[0].date], [5, 3, "Mar 1, 2026"]);
  assert.ok(!JSON.stringify(ej.reviews).includes("Buyer "), "reviewer names are not kept");
  assert.match(ej.notes.join(" "), /1 picture or video file couldn't be downloaded/);
  const ecsv = fs.readFileSync(path.join(e.dir, "reviews.csv"), "utf8");
  assert.ok(ecsv.startsWith("﻿Rating,Date,Title,Review,Verified purchase\r\n") && ecsv.includes('"Review number 3: the tabs were hard to find, and ""links"" broke."'));
  const md = fs.readFileSync(path.join(e.dir, "listing.md"), "utf8");
  assert.ok(md.includes("Price: $4.50+") && md.includes("Rating: 4.8 out of 5 from 312 reviews") && md.includes("Of the 12 saved: 5★ 8   4★ 0   3★ 4"));
  assert.ok(stages.includes("Saving picture 3 of 3") && stages.some((s) => s.startsWith("Reading reviews")));

  // A review limit is respected.
  const few = await collectListing(page, etsyLink, out, { ...opts, maxReviews: 5, savePage: false }, () => {});
  assert.equal(few.reviews, 5);
  assert.equal(path.basename(few.dir), "Etsy - Minimal Digital Planner 2026 Hyperlinked PDF (1234567890) (2)", "a second save never overwrites the first");
  assert.ok(!fs.existsSync(path.join(few.dir, "page.html")));
  const none = await collectListing(page, etsyLink, out, { ...opts, maxReviews: 0 }, () => {});
  assert.equal(none.reviews, 0);

  // Amazon-style listing: pictures and video from the page's data, reviews across pages until a sign-in wall.
  const amazonLink = { site: "amazon", label: "Amazon", id: "B0TEST1234", url: `${origin}/amazon/dp/B0TEST1234`, reviewsOrigin: origin };
  const a = await collectListing(page, amazonLink, out, opts, () => {});
  const aj = JSON.parse(fs.readFileSync(path.join(a.dir, "listing.json"), "utf8"));
  assert.deepEqual([aj.title, aj.shop, aj.price, aj.currency, aj.rating, aj.reviewCount], ["Budget Tracker Spreadsheet Template", "LedgerLeaf", "12.99", "$", 4.3, 1204]);
  assert.deepEqual([a.images, a.videos], [2, 1]);
  assert.ok(aj.details.includes("Instant download") && aj.description.includes("month by month"));
  assert.equal(aj.reviews.length, 8, "two on the listing page plus three on each of two review pages");
  assert.deepEqual([aj.reviews[0].rating, aj.reviews[0].title, aj.reviews[0].verified, aj.reviews[1].verified], [4, "Headline 1", "yes", ""]);
  assert.match(aj.reviews[0].date, /April 1, 2026/);
  assert.match(aj.notes.join(" "), /only shows further reviews to signed-in visitors/);

  // A human check: the person is asked once, and the save continues afterwards.
  asked.length = 0;
  const waits = [];
  const g = await collectListing(page, { ...etsyLink, id: "777", url: `${origin}/guarded` }, out, { ...opts, maxReviews: 0 }, (s) => waits.push(s));
  assert.deepEqual(asked, ["check"]);
  assert.ok(waits.some((s) => s.startsWith("Waiting for you")) && g.images === 2);
  // …and if it isn't completed, the listing fails cleanly with nothing left behind.
  checkSolved = false;
  const before = fs.readdirSync(out).length;
  await assert.rejects(collectListing(page, { ...etsyLink, id: "778", url: `${origin}/guarded` }, out, opts, () => {}), /human check that wasn't completed/);
  await assert.rejects(collectListing(page, { ...etsyLink, id: "779", url: `${origin}/gone` }, out, opts, () => {}), /no longer exists/);
  assert.equal(fs.readdirSync(out).length, before, "failed saves leave no folder");

  // The side-by-side spreadsheet gains one line per listing.
  appendSummary(out, etsyLink, e);
  appendSummary(out, amazonLink, a);
  const summary = fs.readFileSync(path.join(out, "_summary.csv"), "utf8").trim().split("\r\n");
  assert.equal(summary.length, 3);
  assert.ok(summary[1].includes("PaperNorthStudio,$4.50+,4.8,312,12,2,1") && summary[2].includes("LedgerLeaf,$12.99,4.3,1204,8,2,1"));

  await browser.close();
  server.close();
  fs.rmSync(out, { recursive: true, force: true });
  console.log("all tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
