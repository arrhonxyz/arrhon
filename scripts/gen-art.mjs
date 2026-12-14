// Generates the hand-made SVG art in web-src/art/: faceted black-and-white mountain ranges (lit face / shadow face per
// peak, a paler back ridge, snow streaks). Deterministic (seeded), so the files are reproducible. node scripts/gen-art.mjs
import fs from "node:fs";

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function ridge(r, { w, base, top, low, peaks }) {
  const pts = [{ x: -40, y: base - (base - low) * 0.35 }];
  const step = (w + 80) / peaks;
  for (let i = 0; i < peaks; i++) {
    const x0 = -40 + i * step;
    pts.push({ x: x0 + step * (0.35 + r() * 0.3), y: top + r() * (low - top) * 0.55 }); // peak
    pts.push({ x: x0 + step * (0.85 + r() * 0.15), y: low - r() * (low - top) * 0.25 }); // saddle
  }
  pts.push({ x: w + 40, y: base - (base - low) * 0.3 });
  return pts;
}

const f = (n) => n.toFixed(1);

function range({ w, h, seed, tones, peaks, back }) {
  const r = rng(seed);
  const out = [];
  if (back) {
    const b = ridge(r, { w, base: h, top: h * 0.08, low: h * 0.45, peaks: peaks + 2 });
    out.push(`<path fill="${tones.back}" d="M${b.map((p) => `${f(p.x)} ${f(p.y)}`).join("L")}L${w + 40} ${h}L-40 ${h}Z"/>`);
  }
  const pts = ridge(r, { w, base: h, top: h * 0.18, low: h * 0.62, peaks });
  out.push(`<path fill="${tones.shadow}" d="M${pts.map((p) => `${f(p.x)} ${f(p.y)}`).join("L")}L${w + 40} ${h}L-40 ${h}Z"/>`);
  for (let i = 1; i < pts.length - 1; i += 2) {
    const L = pts[i - 1], P = pts[i], R = pts[i + 1];
    const foot = { x: P.x + (R.x - P.x) * (0.15 + r() * 0.25), y: h };
    out.push(`<path fill="${tones.lit}" d="M${f(L.x)} ${f(L.y)}L${f(P.x)} ${f(P.y)}L${f(foot.x)} ${f(foot.y)}L${f(L.x)} ${f(h)}Z"/>`);
    // a mid tone facet and two snow streaks on the lit side
    const mid = { x: P.x + (foot.x - P.x) * 0.45, y: P.y + (h - P.y) * 0.45 };
    out.push(`<path fill="${tones.mid}" d="M${f(P.x)} ${f(P.y)}L${f(mid.x + 18)} ${f(mid.y)}L${f(foot.x)} ${f(foot.y)}L${f(mid.x - 6)} ${f(mid.y + 30)}Z"/>`);
    for (let k = 0; k < 2; k++) {
      const t = 0.08 + r() * 0.22, sx = P.x - (P.x - L.x) * t * (0.6 + r()), sy = P.y + (h - P.y) * t;
      out.push(`<path fill="${tones.snow}" d="M${f(P.x)} ${f(P.y)}L${f(sx)} ${f(sy)}L${f(sx + 10 + r() * 14)} ${f(sy + 26 + r() * 40)}Z"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${out.join("")}</svg>\n`;
}

fs.mkdirSync("web-src/art", { recursive: true });
fs.writeFileSync("web-src/art/peaks-stone.svg", range({ w: 1200, h: 420, seed: 7, peaks: 5, back: true, tones: { back: "#8e8e8e", shadow: "#141414", lit: "#e9e7e3", mid: "#6b6b6b", snow: "#ffffff" } }));
fs.writeFileSync("web-src/art/peaks-cream.svg", range({ w: 900, h: 360, seed: 21, peaks: 4, back: true, tones: { back: "#c9c5be", shadow: "#151515", lit: "#f6f4f0", mid: "#5d5d5d", snow: "#ffffff" } }));
fs.writeFileSync("web-src/art/peaks-ink.svg", range({ w: 1600, h: 300, seed: 3, peaks: 7, back: true, tones: { back: "#1d1d1d", shadow: "#0d0d0d", lit: "#3a3a3a", mid: "#262626", snow: "#5a5a5a" } }));
console.log("wrote web-src/art/peaks-*.svg");
