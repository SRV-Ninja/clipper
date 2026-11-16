// Recognises listing links and turns them into one clean address per listing.

/** Returns { site, label, url, id } for an Etsy or Amazon listing link, or null. */
function parseListing(input) {
  let u;
  try {
    const raw = String(input || "").trim();
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();

  if (/(^|\.)etsy\.com$/.test(host)) {
    const m = /\/listing\/(\d+)/.exec(u.pathname);
    return m ? { site: "etsy", label: "Etsy", id: m[1], url: `https://www.etsy.com/listing/${m[1]}` } : null;
  }
  if (/(^|\.)amazon\.[a-z.]{2,6}$/.test(host)) {
    const m = /\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(u.pathname);
    return m ? { site: "amazon", label: "Amazon", id: m[1].toUpperCase(), url: `https://${host}/dp/${m[1].toUpperCase()}` } : null;
  }
  return null;
}

module.exports = { parseListing };
