const fs = require("fs");
const { LOGOS, logoSvg } = require("./logos");
const SKINS = [
  { n: 1, name: "Noir", note: "Pure black, white type, white buttons. The strictest black and white.", bg: "#000000", panel: "#0c0c0c", line: "#262626", fg: "#ffffff", muted: "#8a8a8a", accent: "#ffffff", ink: "#000000" },
  { n: 2, name: "Paper", note: "White page, black type, black buttons. Bright rooms and daytime.", bg: "#ffffff", panel: "#f6f6f6", line: "#dedede", fg: "#0a0a0a", muted: "#6b6b6b", accent: "#0a0a0a", ink: "#ffffff" },
  { n: 3, name: "Graphite", note: "Soft charcoal greys. Easier on the eyes over long sessions.", bg: "#161616", panel: "#1f1f1f", line: "#323232", fg: "#ececec", muted: "#9a9a9a", accent: "#ececec", ink: "#161616" },
  { n: 4, name: "Signal", note: "Black and white with one orange accent on progress and primary buttons.", bg: "#050505", panel: "#101010", line: "#262626", fg: "#ffffff", muted: "#8a8a8a", accent: "#ff5a1f", ink: "#000000" },
];
const skin = (s) => `
  <figure class="opt">
    <div class="mock" style="background:${s.bg};color:${s.fg};border-color:${s.line}">
      <div class="m-top"><b>SRV STUDIO</b><span style="color:${s.muted}">New</span><span>Downloading 2</span><span style="color:${s.muted}">Done 14</span></div>
      <div class="m-row" style="background:${s.panel};border-color:${s.line}"><span>Studio tour, full cut</span><i style="color:${s.muted}">62%</i><div class="m-bar" style="background:${s.line}"><div style="width:62%;background:${s.accent}"></div></div></div>
      <div class="m-row" style="background:${s.panel};border-color:${s.line}"><span>Client reel, take 3</span><i style="color:${s.muted}">18%</i><div class="m-bar" style="background:${s.line}"><div style="width:18%;background:${s.accent}"></div></div></div>
      <div class="m-btn" style="background:${s.accent};color:${s.ink}">Download</div>
    </div>
    <figcaption><strong>Skin ${s.n} · ${s.name}</strong><span>${s.note}</span></figcaption>
  </figure>`;
const logo = (k) => `
  <figure class="opt">
    <div class="logos">
      <span class="lg">${logoSvg(k, "#000", "#fff")}</span>
      <span class="lg">${logoSvg(k, "#fff", "#000")}</span>
      <span class="sm">${logoSvg(k, "#000", "#fff")}</span>
      <span class="word">SRV STUDIO</span>
    </div>
    <figcaption><strong>Logo ${k} · ${LOGOS[k].name}</strong><span>${LOGOS[k].note}</span></figcaption>
  </figure>`;
fs.writeFileSync(process.argv[2], `<title>SRV Studio Look</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;800&display=swap">
<style>
  /* Layout: two sections of option cards in a responsive grid; each card is a specimen plus a one-line caption. */
  :root { --bg: #fafafa; --fg: #0a0a0a; --muted: #666666; --line: #dcdcdc; --card: #ffffff; --sans: Inter, "Helvetica Neue", system-ui, sans-serif; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #0a0a0a; --fg: #f4f4f4; --muted: #9a9a9a; --line: #2a2a2a; --card: #121212; color-scheme: dark } }
  :root[data-theme="dark"] { --bg: #0a0a0a; --fg: #f4f4f4; --muted: #9a9a9a; --line: #2a2a2a; --card: #121212; color-scheme: dark }
  body { background: var(--bg); color: var(--fg); font: 15px/1.5 var(--sans); padding-block: 40px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
  main { max-width: 980px; margin: 0 auto; display: grid; gap: 36px; }
  h1 { font-size: 30px; font-weight: 600; letter-spacing: -0.03em; margin: 0 0 6px; }
  h2 { font-size: 12px; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); margin: 0 0 14px; }
  p { margin: 0; color: var(--muted); max-width: 60ch; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); gap: 18px; }
  .opt { margin: 0; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px; display: grid; gap: 12px; min-width: 0; }
  figcaption { display: grid; gap: 2px; }
  figcaption span { color: var(--muted); font-size: 14px; }
  .mock { border: 1px solid; border-radius: 10px; padding: 14px; display: grid; gap: 9px; font-size: 12px; }
  .m-top { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 4px; }
  .m-top b { font-weight: 600; letter-spacing: 0.12em; font-size: 11px; margin-right: auto; }
  .m-row { border: 1px solid; border-radius: 8px; padding: 9px 10px; display: grid; grid-template-columns: 1fr auto; gap: 6px 10px; }
  .m-row i { font-style: normal; font-variant-numeric: tabular-nums; }
  .m-bar { grid-column: 1 / -1; height: 3px; border-radius: 2px; overflow: hidden; }
  .m-bar div { height: 100%; }
  .m-btn { justify-self: start; padding: 7px 16px; border-radius: 999px; font-weight: 600; margin-top: 2px; }
  .logos { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .logos svg { display: block; width: 100%; height: 100%; }
  .lg { width: 84px; height: 84px; border-radius: 19px; box-shadow: 0 0 0 1px var(--line); }
  .sm { width: 28px; height: 28px; border-radius: 7px; box-shadow: 0 0 0 1px var(--line); }
  .word { font-weight: 600; letter-spacing: 0.14em; font-size: 13px; }
</style>
<main>
  <header>
    <h1>SRV Studio look</h1>
    <p>Pick one skin as the default and one logo for the app icon. Reply with a number and a letter, for example “2 and B”. All four skins ship in the app and can be switched in Settings.</p>
  </header>
  <section><h2>Skins</h2><div class="grid">${SKINS.map(skin).join("")}</div></section>
  <section><h2>Logos</h2><div class="grid">${Object.keys(LOGOS).map(logo).join("")}</div></section>
</main>
`);
