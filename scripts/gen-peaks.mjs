// Layered mountain ridges (midpoint displacement) for the v3 bands. node scripts/gen-peaks.mjs
import fs from "node:fs";

function rng(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

function ridge(rand, W, H, top, amp, rough, n = 9) {
  const N = 2 ** n;
  const y = new Array(N + 1);
  y[0] = top + (rand() - .5) * amp; y[N] = top + (rand() - .5) * amp;
  for (let step = N, a = amp; step > 1; step /= 2, a *= rough) {
    for (let i = step / 2; i < N; i += step) y[i] = (y[i - step / 2] + y[i + step / 2]) / 2 + (rand() - .5) * a;
  }
  return y.map((v, i) => [(i / N) * W, Math.max(4, Math.min(H, v))]);
}

const path = (pts, W, H) => "M0 " + H + " L" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L") + ` L${W} ${H} Z`;
const line = (pts) => "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");

function svg(seed, W = 1600, H = 320) {
  const r = rng(seed);
  const layers = [
    { top: 120, amp: 150, rough: .56, a: "#4b4b50", b: "#1a1a1d", lit: .28 },
    { top: 175, amp: 120, rough: .54, a: "#2e2e32", b: "#111113", lit: .16 },
    { top: 240, amp: 80, rough: .52, a: "#18181a", b: "#0b0b0c", lit: .08 },
  ];
  let defs = "", body = "";
  layers.forEach((L, i) => {
    const pts = ridge(r, W, H, L.top, L.amp, L.rough);
    defs += `<linearGradient id="g${seed}${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.a}"/><stop offset="1" stop-color="${L.b}"/></linearGradient>`;
    body += `<path d="${path(pts, W, H)}" fill="url(#g${seed}${i})"/>`;
    body += `<path d="${line(pts)}" fill="none" stroke="#fff" stroke-opacity="${L.lit}" stroke-width="1"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs>${defs}</defs>${body}</svg>`;
}

fs.writeFileSync("web-src/art/ridge-a.svg", svg(7));
fs.writeFileSync("web-src/art/ridge-b.svg", svg(23));
fs.writeFileSync("web-src/art/ridge-c.svg", svg(41));
console.log("ridges written");
