// Turns one listing into a folder: pictures, videos, a readable summary, the full data and a reviews spreadsheet.
// It drives a "page" (the app's browser window, or a stand-in during tests) through a small interface:
//   page.load(url)            open an address and wait for it to settle
//   page.run(name, ...args)   call one of the functions in page-extract.js inside the page
//   page.html()               the page's current HTML
//   page.fetch(url)           download a file as the same browser -> Buffer, or null
//   page.attention(reason)    show the window to the person; resolves when they are done or gives up
const fs = require("node:fs");
const path = require("node:path");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A human-like pause between page actions, so the site isn't hammered. */
const pause = (min, max, fast) => sleep(fast ? 5 : min + Math.random() * (max - min));

function safeName(s) {
  return String(s).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 70).trim() || "listing";
}
function freeDir(parent, name) {
  let dir = path.join(parent, name);
  for (let n = 2; fs.existsSync(dir); n++) dir = path.join(parent, `${name} (${n})`);
  return dir;
}
const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Spreadsheet text. The leading mark makes Excel read accents and symbols correctly. */
const toCsv = (rows) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
function extFor(url, type, fallback) {
  const fromType = EXT[String(type || "").split(";")[0].trim().toLowerCase()];
  if (fromType) return fromType;
  const m = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(new URL(url).pathname);
  return m ? m[1].toLowerCase() : fallback;
}

/** Waits until the page is the listing, asking the person for help if the site wants a check or a sign-in. */
async function settle(page, onStage, fast) {
  let state = "loading";
  for (let i = 0; i < 20; i++) {
    state = await page.run("state");
    if (state !== "loading" && state !== "unknown") break;
    await sleep(fast ? 20 : 500);
  }
  if (state === "check" || state === "signin") {
    onStage(state === "check" ? "Waiting for you: complete the check in the browser window" : "Waiting for you: sign in in the browser window");
    const ok = await page.attention(state);
    if (!ok) throw new Error(state === "check" ? "The site asked for a human check that wasn't completed." : "The site asked for a sign-in that wasn't completed.");
    state = await page.run("state");
  }
  return state;
}

async function saveMedia(page, urls, dir, prefix, fallbackExt, onEach) {
  const saved = [];
  for (let i = 0; i < urls.length; i++) {
    onEach(i + 1, urls.length);
    let file = null;
    try {
      const got = await page.fetch(urls[i]);
      if (got && got.bytes.length) {
        fs.mkdirSync(dir, { recursive: true });
        file = path.join(dir, `${prefix}${String(i + 1).padStart(2, "0")}.${extFor(urls[i], got.type, fallbackExt)}`);
        fs.writeFileSync(file, got.bytes);
      }
    } catch {}
    saved.push({ url: urls[i], file: file ? path.relative(path.dirname(dir), file) : null });
  }
  return saved;
}

async function gatherReviews(page, link, want, onStage, fast) {
  const all = [];
  const seen = new Set();
  const add = (list) => {
    let fresh = 0;
    for (const r of list) {
      const key = `${r.rating}|${r.title}|${r.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(r);
      fresh++;
    }
    return fresh;
  };
  if (want <= 0) return { reviews: all, note: "" };
  let note = "";

  if (link.site === "etsy") {
    add(await page.run("etsyReviews"));
    for (let pageNo = 2; all.length < want && pageNo <= 60; pageNo++) {
      onStage(`Reading reviews (${all.length} so far)`);
      if (!(await page.run("etsyNextReviews"))) break;
      // The list is replaced in place; wait until different reviews appear.
      let fresh = 0;
      for (let i = 0; i < 16 && !fresh; i++) {
        await pause(450, 700, fast);
        fresh = add(await page.run("etsyReviews"));
      }
      if (!fresh) break;
      await pause(900, 2200, fast);
    }
  } else {
    add(await page.run("amazonReviews"));
    const origin = link.reviewsOrigin || new URL(link.url).origin;
    for (let pageNo = 1; all.length < want && pageNo <= 50; pageNo++) {
      onStage(`Reading reviews (${all.length} so far)`);
      await pause(1200, 2600, fast);
      await page.load(`${origin}/product-reviews/${link.id}/?pageNumber=${pageNo}&sortBy=recent`);
      const state = await page.run("state");
      if (state === "signin") {
        note = "Amazon only shows further reviews to signed-in visitors. Use “Open browser” to sign in, then run this listing again.";
        break;
      }
      if (state === "check") {
        const ok = await page.attention("check");
        if (!ok) break;
      }
      if (!add(await page.run("amazonReviews"))) break;
    }
  }
  return { reviews: all.slice(0, want), note };
}

function readable(link, d, media, reviews, notes) {
  const stars = (n) => (n == null ? "" : `${n} out of 5`);
  const lines = [
    `# ${d.title || "Untitled listing"}`, "",
    `Link: ${link.url}`,
    `Saved: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, "",
    `Shop: ${d.shop || "not found"}`,
    `Price: ${d.priceShown || [d.price, d.currency].filter(Boolean).join(" ") || "not found"}`,
    `Rating: ${stars(d.rating) || "not found"}${d.reviewCount != null ? ` from ${d.reviewCount} reviews` : ""}`,
    `Pictures saved: ${media.images.filter((m) => m.file).length} of ${media.images.length}`,
    `Videos saved: ${media.videos.filter((m) => m.file).length} of ${media.videos.length}`,
    `Reviews saved: ${reviews.length}`,
  ];
  if (notes.length) lines.push("", "## Notes", "", ...notes.map((n) => `- ${n}`));
  if (d.details && d.details.length) lines.push("", "## Details", "", ...d.details.map((x) => `- ${x.replace(/\n+/g, " ")}`));
  lines.push("", "## Description", "", d.description || "not found");
  if (d.tags && d.tags.length) lines.push("", "## Tags", "", d.tags.join(", "));
  if (reviews.length) {
    const count = [5, 4, 3, 2, 1].map((s) => `${s}★ ${reviews.filter((r) => Math.round(r.rating) === s).length}`).join("   ");
    lines.push("", "## Reviews", "", `Of the ${reviews.length} saved: ${count}`, "", "The full list is in reviews.csv.");
  }
  return lines.join("\n") + "\n";
}

/**
 * Saves one listing. Returns { dir, title, price, rating, reviewCount, images, videos, reviews, notes }.
 * opts.fast shortens every wait (tests only).
 */
async function collectListing(page, link, outRoot, opts, onStage = () => {}) {
  const fast = !!opts.fast;
  onStage("Opening the listing");
  await page.load(link.url);
  const state = await settle(page, onStage, fast);
  if (state === "missing") throw new Error("That listing no longer exists.");
  if (state !== "listing") throw new Error("The page didn't look like a listing. Open it in the browser window to see what the site showed.");

  onStage("Reading the listing");
  await pause(600, 1400, fast);
  const d = await page.run(link.site);
  if (!d || !d.title) throw new Error("The listing's details couldn't be read. The site may have changed its layout.");
  const html = opts.savePage ? await page.html() : null;

  const dir = freeDir(outRoot, `${link.label} - ${safeName(d.title)} (${link.id})`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const media = {
      images: await saveMedia(page, d.images.slice(0, 60), path.join(dir, "images"), "image-", "jpg", (i, n) => onStage(`Saving picture ${i} of ${n}`)),
      videos: await saveMedia(page, d.videos.slice(0, 10), path.join(dir, "videos"), "video-", "mp4", (i, n) => onStage(`Saving video ${i} of ${n}`)),
    };
    const { reviews, note } = await gatherReviews(page, link, opts.maxReviews, onStage, fast);

    const notes = [];
    if (note) notes.push(note);
    const missed = media.images.filter((m) => !m.file).length + media.videos.filter((m) => !m.file).length;
    if (missed) notes.push(`${missed} picture or video file${missed === 1 ? "" : "s"} couldn't be downloaded.`);
    if (!d.images.length) notes.push("No pictures were found on the page.");
    if (opts.maxReviews > 0 && !reviews.length && d.reviewCount) notes.push("The listing has reviews but none could be read. The site may have changed its layout.");
    if (!d.price && !d.priceShown) notes.push("The price couldn't be read.");

    onStage("Writing the files");
    fs.writeFileSync(path.join(dir, "listing.json"), JSON.stringify({ link: link.url, site: link.site, id: link.id, savedAt: new Date().toISOString(), ...d, images: media.images, videos: media.videos, reviews, notes }, null, 2));
    fs.writeFileSync(path.join(dir, "listing.md"), readable(link, d, media, reviews, notes));
    // Reviewer names are left out on purpose: the feedback is what matters, not who wrote it.
    fs.writeFileSync(path.join(dir, "reviews.csv"), toCsv([["Rating", "Date", "Title", "Review", "Verified purchase"], ...reviews.map((r) => [r.rating ?? "", r.date, r.title, r.text, r.verified])]));
    if (html) fs.writeFileSync(path.join(dir, "page.html"), html);

    return {
      dir, title: d.title, shop: d.shop, price: d.priceShown || [d.price, d.currency].filter(Boolean).join(" "), rating: d.rating, reviewCount: d.reviewCount,
      images: media.images.filter((m) => m.file).length, videos: media.videos.filter((m) => m.file).length, reviews: reviews.length, notes,
    };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

/** Adds one line per saved listing to a spreadsheet in the save folder, for comparing listings side by side. */
function appendSummary(outRoot, link, r) {
  const file = path.join(outRoot, "_summary.csv");
  const head = ["Saved", "Site", "Title", "Shop", "Price", "Rating", "Reviews on site", "Reviews saved", "Pictures", "Videos", "Link", "Folder"];
  const row = [new Date().toISOString().slice(0, 10), link.label, r.title, r.shop, r.price, r.rating ?? "", r.reviewCount ?? "", r.reviews, r.images, r.videos, link.url, path.basename(r.dir)];
  if (!fs.existsSync(file)) fs.writeFileSync(file, toCsv([head, row]));
  else fs.appendFileSync(file, row.map(csvCell).join(",") + "\r\n");
}

module.exports = { collectListing, appendSummary, toCsv, safeName };
