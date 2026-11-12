// Saves one image for a link: a video's thumbnail, a profile picture, or the main picture of a page.
const fs = require("node:fs");
const { toUrl, parseVideoId, safeName, freePath } = require("./core");

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/bmp": "bmp" };
const MAX_BYTES = 60 * 1024 * 1024;

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** Reads a <meta property="og:image" content="…"> style tag, whichever order its attributes come in. */
function meta(html, names) {
  for (const name of names) {
    const tag = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i").exec(html);
    const content = tag && /content=["']([^"']+)["']/i.exec(tag[0]);
    if (content) return decode(content[1]);
  }
  return null;
}

function get(url, signal) {
  const host = new URL(url).hostname;
  const headers = { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9" };
  // Skips YouTube's cookie-consent page, which otherwise replaces the channel page in some countries.
  if (/(^|\.)youtube\.com$/.test(host)) headers.Cookie = "SOCS=CAI; CONSENT=YES+1";
  return fetch(url, { headers, redirect: "follow", signal });
}

/**
 * Works out what to fetch for a link, without fetching it.
 * Returns { kind, name, candidates } where candidates are image addresses to try in order,
 * or { kind: "page", url } when the page itself has to be read first.
 */
function plan(input) {
  const url = toUrl(input);
  if (!url) return null;
  const host = url.hostname.toLowerCase();

  const videoId = parseVideoId(url.href);
  if (videoId) {
    const at = (f) => `https://i.ytimg.com/vi/${videoId}/${f}.jpg`;
    return { kind: "YouTube thumbnail", name: `YouTube thumbnail ${videoId}`, candidates: [at("maxresdefault"), at("sddefault"), at("hqdefault")] };
  }
  if (/(^|\.)google\.[a-z.]{2,6}$/.test(host)) {
    const direct = url.searchParams.get("imgurl") || url.searchParams.get("mediaurl");
    if (direct && toUrl(direct)) return { kind: "Google image", name: nameFromUrl(direct), candidates: [toUrl(direct).href] };
    throw new Error("That Google link doesn't point at one picture. Click the picture in Google Images, then copy the link from the address bar or use “Copy image address”.");
  }
  const kind = /(^|\.)instagram\.com$/.test(host) ? "Instagram picture" : /(^|\.)youtube\.com$/.test(host) ? "YouTube channel picture" : "Image";
  return { kind, url: url.href };
}

function nameFromUrl(u) {
  const last = decodeURIComponent(new URL(u).pathname.split("/").filter(Boolean).pop() || "").replace(/\.[a-z0-9]{2,5}$/i, "");
  return last.length > 2 ? last : `${new URL(u).hostname} image`;
}

async function saveResponse(res, dir, name) {
  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_BYTES) return null;
  fs.mkdirSync(dir, { recursive: true });
  const out = freePath(dir, safeName(name), ext);
  fs.writeFileSync(out, bytes);
  return out;
}

/** Downloads the image for `input` into `dir` and returns the saved file's path. */
async function saveImage(input, dir, handle = {}) {
  const controller = new AbortController();
  handle.abort = () => controller.abort();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const p = plan(input);
    if (!p) throw new Error("That isn't a web link.");
    let { candidates, name } = p;

    if (!candidates) {
      const res = await get(p.url, controller.signal);
      if (!res.ok) throw new Error(`The site refused the request (${res.status}).`);
      const direct = await saveResponse(res.clone(), dir, nameFromUrl(p.url));
      if (direct) return direct;
      const html = await res.text();
      const image = meta(html, ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]);
      if (!image)
        throw new Error(p.kind === "Instagram picture"
          ? "Instagram didn't show this page without a login. Only public posts and profiles work, and not always."
          : "No picture was found on that page.");
      candidates = [new URL(image, p.url).href];
      name = meta(html, ["og:title", "twitter:title"]) || nameFromUrl(p.url);
    }

    for (const c of candidates) {
      const res = await get(c, controller.signal);
      if (!res.ok) continue;
      const out = await saveResponse(res, dir, name);
      if (out) return out;
    }
    throw new Error("The picture couldn't be downloaded.");
  } catch (e) {
    if (handle.cancelled) throw Object.assign(new Error("Cancelled."), { cancelled: true });
    if (e.name === "AbortError" || e.name === "TimeoutError") throw new Error("The site took too long to answer.");
    if (/fetch failed/i.test(e.message)) throw new Error("Couldn't reach the site. Check the internet connection.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { plan, saveImage, meta };
