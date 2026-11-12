// Caption styling: turns a style (font, colours, lines, animation…) and word timings into an ASS subtitle file.
const { FONTS, nearestWeight } = require("./fonts");

const W = 1080;
const H = 1920;
const SIZES = { s: { px: 60, chars: 30, words: 6 }, m: { px: 82, chars: 22, words: 4 }, l: { px: 104, chars: 17, words: 3 }, xl: { px: 128, chars: 12, words: 2 } };
const ANIMATIONS = {
  none: "None",
  pop: "Pop in",
  fade: "Fade",
  slide: "Slide up",
  bounce: "Bounce the spoken word",
  reveal: "Reveal word by word",
};
const MODES = { word: "Colour the spoken word", karaoke: "Fill in as spoken", none: "Plain" };
const SHADOWS = { none: "None", soft: "Soft", hard: "Hard" };
const POSITIONS = { auto: "Auto", bottom: "Bottom", middle: "Middle", top: "Top" };

const DEFAULT = {
  font: "Montserrat", weight: 800, italic: false, size: "m", upper: false, lines: 1,
  color: "#FFFFFF", gradient: null, highlight: "#FF5A1F", mode: "word",
  outline: 8, outlineColor: "#000000", shadow: "soft", box: false, animation: "none", position: "auto",
};

/** Ready-made looks. Each is a complete style; anything can be changed afterwards. */
const PRESETS = [
  { id: "signal", name: "Signal", font: "Montserrat", weight: 800, highlight: "#FF5A1F" },
  { id: "punch", name: "Punch", font: "Anton", size: "xl", upper: true, highlight: "#FFE600", outline: 10, shadow: "hard", animation: "pop" },
  { id: "clean", name: "Clean", font: "Inter", weight: 600, size: "s", lines: 2, mode: "none", outline: 3, highlight: null },
  { id: "bar", name: "Bar", font: "Poppins", weight: 600, size: "s", lines: 2, mode: "none", box: true, outline: 0, shadow: "none", highlight: null },
  { id: "karaoke", name: "Karaoke", font: "Poppins", weight: 800, lines: 2, mode: "karaoke", outline: 6 },
  { id: "sunset", name: "Sunset", font: "Montserrat", weight: 900, size: "l", upper: true, color: "#FFE259", gradient: "#FF5A1F", mode: "none", highlight: null, outline: 9, animation: "pop" },
  { id: "ocean", name: "Ocean", font: "Outfit", weight: 800, size: "l", color: "#7CF7FF", gradient: "#2F6BFF", mode: "none", highlight: null, outline: 8 },
  { id: "mint", name: "Mint", font: "Rubik", weight: 800, color: "#FFFFFF", highlight: "#3DFFA2", outline: 7, animation: "bounce" },
  { id: "bubble", name: "Bubble", font: "Fredoka", weight: 700, size: "l", highlight: "#FF7AD9", outline: 9, animation: "bounce" },
  { id: "comic", name: "Comic", font: "Bangers", size: "xl", upper: true, color: "#FFE600", highlight: "#FFFFFF", outline: 10, shadow: "hard", animation: "pop" },
  { id: "arcade", name: "Arcade", font: "Luckiest Guy", size: "l", upper: true, color: "#FFFFFF", highlight: "#39FF14", outline: 10, shadow: "hard", animation: "pop" },
  { id: "marker", name: "Marker", font: "Permanent Marker", size: "l", color: "#FFFFFF", highlight: "#FFD23F", outline: 7 },
  { id: "headline", name: "Headline", font: "Bebas Neue", size: "xl", upper: true, mode: "none", highlight: null, outline: 6, animation: "slide" },
  { id: "condensed", name: "Condensed", font: "Barlow Condensed", weight: 800, size: "l", upper: true, italic: true, highlight: "#FF3B3B", outline: 8 },
  { id: "editorial", name: "Editorial", font: "Playfair Display", weight: 700, italic: true, size: "m", lines: 2, mode: "none", highlight: null, outline: 3, animation: "fade" },
  { id: "serif", name: "Serif", font: "DM Serif Display", size: "l", color: "#FFF4D6", mode: "none", highlight: null, outline: 4, shadow: "hard" },
  { id: "block", name: "Block", font: "Archivo Black", size: "l", upper: true, highlight: "#00E5FF", outline: 9, shadow: "hard" },
  { id: "titan", name: "Titan", font: "Titan One", size: "l", color: "#FFFFFF", gradient: "#FFC2E2", mode: "none", highlight: null, outline: 9, animation: "bounce" },
  { id: "spartan", name: "Spartan", font: "League Spartan", weight: 900, size: "l", upper: true, mode: "karaoke", outline: 7 },
  { id: "typewriter", name: "Typewriter", font: "Space Grotesk", weight: 700, size: "m", lines: 2, mode: "none", highlight: null, outline: 5, animation: "reveal" },
  { id: "neon", name: "Neon", font: "Sora", weight: 800, color: "#E9FF70", gradient: "#70FFB8", mode: "none", highlight: null, outline: 6, outlineColor: "#10241A", shadow: "soft", animation: "fade" },
  { id: "gold", name: "Gold", font: "Oswald", weight: 700, size: "l", upper: true, color: "#FFF1B8", gradient: "#D99A1C", mode: "none", highlight: null, outline: 7 },
  { id: "soft", name: "Soft", font: "Nunito", weight: 800, size: "m", lines: 2, highlight: "#A5B4FF", outline: 5, shadow: "soft", animation: "fade" },
  { id: "lilita", name: "Lilita", font: "Lilita One", size: "l", color: "#FFFFFF", highlight: "#FF8A00", outline: 9, shadow: "hard", animation: "pop" },
].map((p) => ({ ...DEFAULT, ...p }));

const hex = (v, fallback) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : fallback);

/** Fills in defaults and discards anything that isn't a known option. */
function normalize(style) {
  const s = { ...DEFAULT, ...(style && typeof style === "object" ? style : {}) };
  const family = FONTS.some((f) => f.family === s.font) ? s.font : DEFAULT.font;
  return {
    font: family,
    weight: nearestWeight(family, Number(s.weight) || 700),
    italic: !!s.italic,
    size: SIZES[s.size] ? s.size : "m",
    upper: !!s.upper,
    lines: Number(s.lines) === 2 ? 2 : 1,
    color: hex(s.color, "#FFFFFF"),
    gradient: hex(s.gradient, null),
    highlight: hex(s.highlight, null),
    mode: MODES[s.mode] ? s.mode : "word",
    outline: Math.min(14, Math.max(0, Math.round(Number(s.outline)) || 0)),
    outlineColor: hex(s.outlineColor, "#000000"),
    shadow: SHADOWS[s.shadow] ? s.shadow : "soft",
    box: !!s.box,
    animation: ANIMATIONS[s.animation] ? s.animation : "none",
    position: POSITIONS[s.position] ? s.position : "auto",
  };
}

/* ---------- ASS helpers ---------- */
const assTime = (t) => {
  const cs = Math.max(0, Math.round(t * 100));
  const p = (n) => String(n).padStart(2, "0");
  return `${Math.floor(cs / 360000)}:${p(Math.floor(cs / 6000) % 60)}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`;
};
const assText = (s) => String(s).replace(/[{}\\]/g, "").replace(/\s+/g, " ");
/** "#RRGGBB" -> ASS "&HBBGGRR&" */
const assColor = (h) => `&H${h.slice(5, 7)}${h.slice(3, 5)}${h.slice(1, 3)}&`.toUpperCase();
const mix = (a, b, t) => {
  const c = (i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0");
  return `#${c(1)}${c(3)}${c(5)}`;
};

/** Splits the words of a clip into on-screen chunks of one or two lines. Each chunk is an array of lines of words. */
function chunk(words, style) {
  const size = SIZES[style.size];
  const chunks = [];
  let lines = [[]];
  const close = () => {
    if (lines[0].length) chunks.push(lines);
    lines = [[]];
  };
  const count = () => lines.reduce((n, l) => n + l.length, 0);
  let prev = null;
  for (const w of words) {
    if (prev && (w.s - prev.e > 0.6 || /[.?!]$/.test(prev.w))) close();
    let line = lines[lines.length - 1];
    const chars = line.reduce((n, x) => n + x.w.length + 1, 0);
    if (line.length && (chars + w.w.length > size.chars || count() >= size.words * style.lines)) {
      if (lines.length < style.lines && count() < size.words * style.lines) lines.push((line = []));
      else {
        close();
        line = lines[0];
      }
    }
    line.push(w);
    prev = w;
  }
  close();
  return chunks;
}

/** Where the caption block sits for each video layout. Returns { an, y } (ASS alignment and anchor height). */
function placement(position, layout) {
  const pos = position === "auto" ? (layout === "split" || layout === "gameplay" ? "seam" : "bottom") : position;
  if (pos === "seam") return { an: 5, y: layout === "gameplay" ? 640 : 960 };
  if (pos === "middle") return { an: 5, y: 960 };
  if (pos === "top") return { an: 8, y: 330 };
  return { an: 2, y: layout === "fit" ? 1500 : 1460 };
}

/**
 * Builds the subtitle file for one clip.
 * `fontName` is the family name inside the font file; `italic` requests a slant from the renderer.
 * `style` null means no captions (only the title).
 */
function buildAss({ words, start, end, title, style, fontName, italic, layout }) {
  const st = style ? normalize(style) : null;
  const events = [];
  const titleY = layout === "fit" ? 400 : layout === "split" || layout === "gameplay" ? 90 : 210;
  if (title) events.push(`Dialogue: 2,${assTime(0)},${assTime(Math.min(4, end - start))},Title,,0,0,0,,${assText(title)}`);

  if (st) {
    const size = SIZES[st.size];
    const { an, y } = placement(st.position, layout);
    const show = (w) => (st.upper ? assText(w).toUpperCase() : assText(w));
    const base = assColor(st.color);
    const inClip = words.filter((w) => w.s >= start - 0.05 && w.e <= end + 0.3);
    const chunks = chunk(inClip, st);
    const perWord = st.mode !== "none" || st.animation === "bounce" || st.animation === "reveal";

    chunks.forEach((lines, ci) => {
      const flat = lines.flat();
      const chunkStart = flat[0].s;
      const chunkEnd = Math.min(flat[flat.length - 1].e + 0.25, chunks[ci + 1] ? chunks[ci + 1][0][0].s : end);

      // Vertical extent of this block on screen, used to slice a gradient into horizontal bands.
      const height = lines.length * size.px * 1.22;
      const top = an === 2 ? y - height : an === 8 ? y : y - height / 2;
      const bands = st.gradient ? 10 : 1;

      const steps = perWord ? flat.map((w, i) => ({ from: w.s, to: flat[i + 1] ? flat[i + 1].s : chunkEnd, active: i })) : [{ from: chunkStart, to: chunkEnd, active: -1 }];
      steps.forEach((step, si) => {
        const first = si === 0;
        const last = si === steps.length - 1;
        let lead = `\\an${an}\\pos(${W / 2},${y})`;
        if (first && st.animation === "pop") lead += `\\fscx72\\fscy72\\t(0,120,\\fscx100\\fscy100)`;
        if (first && st.animation === "slide") lead = `\\an${an}\\move(${W / 2},${y + 60},${W / 2},${y},0,170)\\fad(110,0)`;
        if (st.animation === "fade") lead += `\\fad(${first ? 150 : 0},${last ? 110 : 0})`;

        for (let b = 0; b < bands; b++) {
          const colour = st.gradient ? assColor(mix(st.color, st.gradient, b / (bands - 1))) : base;
          const reset = `{\\c${colour}\\fscx100\\fscy100\\alpha&H00&}`;
          let n = -1;
          const text = lines.map((line) => line.map((w) => {
            n++;
            const word = show(w.w);
            if (step.active < 0) return word;
            const spoken = n <= step.active;
            const current = n === step.active;
            let tags = "";
            if (st.animation === "reveal" && !spoken) tags += "\\alpha&HFF&";
            if (st.mode === "karaoke" && !spoken) tags += "\\alpha&H88&";
            if (st.mode === "word" && current && st.highlight) tags += `\\c${assColor(st.highlight)}`;
            if (st.animation === "bounce" && current) tags += "\\fscx116\\fscy116";
            return tags ? `{${tags}}${word}${reset}` : word;
          }).join(" ")).join("\\N");
          // The first and last bands run to the screen edges so outlines and shadows are never cut off.
          const clip = st.gradient
            ? `\\clip(0,${b === 0 ? 0 : Math.round(top + (height * b) / bands)},${W},${b === bands - 1 ? H : Math.round(top + (height * (b + 1)) / bands)})`
            : "";
          events.push(`Dialogue: 0,${assTime(step.from - start)},${assTime(step.to - start)},Cap,,0,0,0,,{${lead}${clip}\\c${colour}}${text}`);
        }
      });
    });
  }

  const c = st || normalize(null);
  const shadow = c.shadow === "none" ? 0 : c.shadow === "hard" ? 7 : 3;
  const back = c.shadow === "hard" ? "&H00000000" : "&H96000000";
  const outline = `&H00${assColor(c.outlineColor).slice(2, 8)}`;
  const it = italic ? -1 : 0;
  const capStyle = c.box
    ? `Style: Cap,${fontName},${SIZES[c.size].px},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,${it},0,0,100,100,0,0,3,18,0,2,60,60,0,1`
    : `Style: Cap,${fontName},${SIZES[c.size].px},&H00FFFFFF,&H00FFFFFF,${outline},${back},0,${it},0,0,100,100,0,0,1,${c.outline},${shadow},2,60,60,0,1`;
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${capStyle}
Style: Title,${fontName},56,&H00FFFFFF,&H00FFFFFF,&HC8000000,&HC8000000,0,0,0,0,100,100,0,0,3,18,0,8,90,90,${titleY},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}

module.exports = { PRESETS, ANIMATIONS, MODES, SHADOWS, POSITIONS, SIZES, DEFAULT, normalize, chunk, buildAss, assColor };
