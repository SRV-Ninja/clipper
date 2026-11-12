// Original logo marks for SRV Studio. Each draws in `fg` on a rounded `bg` square, viewBox 0 0 64 64.
const wrap = (bg, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${bg}"/>${inner}</svg>`;
const LOGOS = {
  A: { name: "Monogram", note: "SRV lettermark. Reads as the studio's own stamp.",
    draw: (fg) => `<text x="32" y="40.5" text-anchor="middle" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="800" font-size="23" letter-spacing="-1.2" fill="${fg}">SRV</text>` },
  B: { name: "Trim", note: "Two trim handles around a play mark. Says what the app does.",
    draw: (fg) => `<rect x="13" y="16" width="5" height="32" rx="2.5" fill="${fg}"/><rect x="46" y="16" width="5" height="32" rx="2.5" fill="${fg}"/><path d="M26 22v20l15-10z" fill="${fg}"/>` },
  C: { name: "Drop", note: "A download arrow landing on a line. The most literal.",
    draw: (fg) => `<path d="M32 13v25M21 28l11 11 11-11" fill="none" stroke="${fg}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 50h28" stroke="${fg}" stroke-width="5" stroke-linecap="round"/>` },
  D: { name: "Frame", note: "Viewfinder corners around a dot. Quiet and camera-like.",
    draw: (fg) => `<path d="M16 27V16h11M37 16h11v11M48 37v11H37M27 48H16V37" fill="none" stroke="${fg}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="32" r="5.5" fill="${fg}"/>` },
};
const logoSvg = (key, bg = "#000", fg = "#fff") => wrap(bg, LOGOS[key].draw(fg));
module.exports = { LOGOS, logoSvg };
