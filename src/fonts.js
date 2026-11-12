// Caption fonts. All are open-licensed families from Google Fonts, downloaded the first time each is used
// and kept in the app's data folder, so the installer stays small.
const fs = require("node:fs");
const path = require("node:path");

/** weights: what the family offers; italic: whether it has a true italic (otherwise a slant is simulated). */
const FONTS = [
  { family: "Montserrat", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Sans" },
  { family: "Poppins", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Sans" },
  { family: "Inter", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Sans" },
  { family: "Roboto", weights: [400, 500, 700, 900], italic: true, kind: "Sans" },
  { family: "Open Sans", weights: [400, 500, 600, 700, 800], italic: true, kind: "Sans" },
  { family: "Lato", weights: [400, 700, 900], italic: true, kind: "Sans" },
  { family: "Nunito", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Rounded" },
  { family: "Rubik", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Rounded" },
  { family: "Fredoka", weights: [400, 500, 600, 700], italic: false, kind: "Rounded" },
  { family: "Raleway", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Sans" },
  { family: "Outfit", weights: [400, 500, 600, 700, 800, 900], italic: false, kind: "Sans" },
  { family: "Sora", weights: [400, 500, 600, 700, 800], italic: false, kind: "Sans" },
  { family: "Space Grotesk", weights: [400, 500, 600, 700], italic: false, kind: "Sans" },
  { family: "League Spartan", weights: [400, 500, 600, 700, 800, 900], italic: false, kind: "Sans" },
  { family: "Oswald", weights: [400, 500, 600, 700], italic: false, kind: "Condensed" },
  { family: "Barlow Condensed", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Condensed" },
  { family: "Bebas Neue", weights: [400], italic: false, kind: "Condensed" },
  { family: "Anton", weights: [400], italic: false, kind: "Condensed" },
  { family: "Archivo Black", weights: [400], italic: false, kind: "Heavy" },
  { family: "Titan One", weights: [400], italic: false, kind: "Heavy" },
  { family: "Lilita One", weights: [400], italic: false, kind: "Heavy" },
  { family: "Luckiest Guy", weights: [400], italic: false, kind: "Display" },
  { family: "Bangers", weights: [400], italic: false, kind: "Display" },
  { family: "Permanent Marker", weights: [400], italic: false, kind: "Hand" },
  { family: "Playfair Display", weights: [400, 500, 600, 700, 800, 900], italic: true, kind: "Serif" },
  { family: "DM Serif Display", weights: [400], italic: true, kind: "Serif" },
];

const byFamily = (family) => FONTS.find((f) => f.family === family) || FONTS[0];

/** The weight the family really has that is closest to the one asked for. */
function nearestWeight(family, weight) {
  const w = byFamily(family).weights;
  return w.reduce((best, x) => (Math.abs(x - weight) < Math.abs(best - weight) ? x : best), w[0]);
}

/**
 * The family name stored inside a font file (name table, id 1). Captions must ask for exactly this
 * name, which for heavier weights is not the plain family ("Montserrat ExtraBold", not "Montserrat").
 */
function readFamilyName(file) {
  const b = fs.readFileSync(file);
  const tables = b.readUInt16BE(4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (b.toString("latin1", rec, rec + 4) !== "name") continue;
    const base = b.readUInt32BE(rec + 8);
    const count = b.readUInt16BE(base + 2);
    const strings = base + b.readUInt16BE(base + 4);
    let fallback = null;
    for (let n = 0; n < count; n++) {
      const r = base + 6 + n * 12;
      if (b.readUInt16BE(r + 6) !== 1) continue;
      const platform = b.readUInt16BE(r);
      const raw = b.subarray(strings + b.readUInt16BE(r + 10), strings + b.readUInt16BE(r + 10) + b.readUInt16BE(r + 8));
      // Windows names are UTF-16BE; Mac names are single-byte.
      if (platform === 3) return Buffer.from(raw).swap16().toString("utf16le");
      if (platform === 1 && !fallback) fallback = raw.toString("latin1");
    }
    return fallback;
  }
  return null;
}

/**
 * Makes sure the font file for a family/weight/italic is on disk, downloading it if needed.
 * Returns { file, name, italic } where `name` is what to put in the caption style and `italic`
 * says whether a slant should be requested from the renderer (true italics and simulated ones alike).
 */
async function ensureFont(dir, family, weight, italic, signal) {
  const font = byFamily(family);
  const w = nearestWeight(font.family, weight);
  const trueItalic = !!italic && font.italic;
  const file = path.join(dir, `${font.family.replace(/ /g, "")}-${w}${trueItalic ? "i" : ""}.ttf`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    const single = font.weights.length === 1;
    const axis = trueItalic ? (single ? ":ital@1" : `:ital,wght@1,${w}`) : single ? "" : `:wght@${w}`;
    // Asking without a modern browser signature makes Google Fonts answer with plain .ttf files.
    const css = await fetch(`https://fonts.googleapis.com/css2?family=${font.family.replace(/ /g, "+")}${axis}`, { headers: { "User-Agent": "Mozilla/5.0" }, signal });
    if (!css.ok) throw new Error(`The font ${font.family} couldn't be downloaded (${css.status}).`);
    const url = /url\((https:\/\/[^)]+\.(?:ttf|otf))\)/.exec(await css.text());
    if (!url) throw new Error(`The font ${font.family} couldn't be downloaded.`);
    const res = await fetch(url[1], { signal });
    if (!res.ok) throw new Error(`The font ${font.family} couldn't be downloaded (${res.status}).`);
    const tmp = file + ".part";
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    fs.renameSync(tmp, file);
  }
  return { file, name: readFamilyName(file) || font.family, italic: !!italic };
}

module.exports = { FONTS, nearestWeight, readFamilyName, ensureFont };
