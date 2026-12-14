// Ember smoke wisps behind the hero subject: a few soft radial puffs drifting up. Canvas 2D, 30 fps, paused
// off-screen and in hidden tabs; reduced motion draws one still frame.
import { reduced } from "./core.js";

const PUFFS = 14;
const FRAME_MS = 1000 / 30;

export function smoke(canvas) {
  if (!canvas) return;
  const g = canvas.getContext("2d");
  let w = 0, hgt = 0, puffs = [], visible = true, last = 0;
  const spawn = (fresh) => ({
    x: w * (0.3 + Math.random() * 0.4), y: fresh ? hgt * (0.75 + Math.random() * 0.2) : hgt * Math.random(),
    r: 40 + Math.random() * 90, vy: 8 + Math.random() * 14, vx: (Math.random() - 0.5) * 6,
    a: 0.05 + Math.random() * 0.09, warm: Math.random() < 0.6,
  });
  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio, 1.5);
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    puffs = Array.from({ length: PUFFS }, () => spawn(false));
  }
  function draw(dt) {
    g.clearRect(0, 0, w, hgt);
    for (const p of puffs) {
      p.y -= p.vy * dt; p.x += p.vx * dt; p.r += dt * 6;
      if (p.y + p.r < 0) Object.assign(p, spawn(true));
      const fade = Math.min(1, p.y / (hgt * 0.5));
      const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      const c = p.warm ? "255,90,31" : "40,40,40";
      grad.addColorStop(0, `rgba(${c},${p.a * fade})`);
      grad.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = grad;
      g.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }
  }
  const still = reduced();
  // resizing clears the canvas, so the reduced-motion still frame is redrawn after every resize
  const resize = () => { size(); if (still) draw(0); };
  resize();
  new ResizeObserver(resize).observe(canvas);
  if (still) return;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(canvas);
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (!visible || document.hidden || now - last < FRAME_MS) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    draw(dt);
  };
  requestAnimationFrame(loop);
}
