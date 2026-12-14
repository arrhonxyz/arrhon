// Falling burnt tokens for the tripwire band: small ember sparks and grey token flakes falling into a dead-address
// slot. Canvas 2D, 30 fps, paused off-screen; reduced motion draws one still frame.
import { reduced } from "./core.js";

export function embers(canvas) {
  if (!canvas) return;
  const g = canvas.getContext("2d");
  let w = 0, hgt = 0, dpr = 1, parts = [], visible = false, last = 0;
  const spawn = (fresh) => ({
    x: w * (0.5 + (Math.random() - 0.5) * 0.34), y: fresh ? -10 : Math.random() * hgt,
    vx: (Math.random() - 0.5) * 8, vy: 24 + Math.random() * 60,
    s: Math.random() < 0.3 ? 2 + Math.random() * 3 : 0.8 + Math.random() * 1.6,
    ember: Math.random() < 0.55, life: Math.random(),
  });
  function size() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio, 2);
    w = r.width; hgt = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    parts = Array.from({ length: Math.round(w / 3.2) }, () => spawn(false));
  }
  function draw(dt) {
    g.clearRect(0, 0, w, hgt);
    // the dead-address slot at the bottom
    g.strokeStyle = "rgba(236,233,228,.35)";
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(w * 0.22, hgt - 46); g.lineTo(w * 0.78, hgt - 46); g.stroke();
    g.fillStyle = "rgba(236,233,228,.55)";
    g.font = "500 10px 'JetBrains Mono', monospace";
    g.textAlign = "center";
    g.fillText("0x000000000000000000000000000000000000dEaD", w / 2, hgt - 24);
    // the column of light the burn falls through
    const col = g.createLinearGradient(0, 0, 0, hgt);
    col.addColorStop(0, "rgba(255,90,31,0)"); col.addColorStop(0.7, "rgba(255,90,31,.07)"); col.addColorStop(1, "rgba(255,90,31,0)");
    g.fillStyle = col;
    g.fillRect(w * 0.33, 0, w * 0.34, hgt - 46);
    for (const p of parts) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.life += dt * 0.4;
      if (p.y > hgt - 50) Object.assign(p, spawn(true));
      const a = Math.max(0, Math.min(1, (hgt - 50 - p.y) / 120));
      if (p.ember) {
        g.fillStyle = `rgba(255,${90 + Math.round(60 * Math.sin(p.life * 6) ** 2)},31,${0.85 * a})`;
        g.beginPath(); g.arc(p.x, p.y, p.s * 0.7, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = `rgba(200,197,190,${0.5 * a})`;
        g.save(); g.translate(p.x, p.y); g.rotate(p.life * 3); g.fillRect(-p.s, -p.s * 0.4, p.s * 2, p.s * 0.8); g.restore();
      }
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
    if (!visible || document.hidden || now - last < 33) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    draw(dt);
  };
  requestAnimationFrame(loop);
}
