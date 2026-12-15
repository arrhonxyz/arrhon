// Hero background: a glitching star field. Three depth layers twinkle and drift with the pointer (only the
// background follows it); every few seconds a short glitch burst shifts horizontal bands, splits colour and streaks
// a few stars. 2D canvas, 30 fps, paused off-screen and in hidden tabs; one static frame with reduced motion.

const LAYERS = [{ n: .55, size: .6, depth: .25 }, { n: .32, size: 1, depth: .6 }, { n: .13, size: 1.9, depth: 1 }];

export function mountStars(canvas, hero, pointer, { still = false } = {}) {
  const ctx = canvas.getContext("2d");
  const buf = document.createElement("canvas");
  const bctx = buf.getContext("2d");
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const count = matchMedia("(max-width: 760px)").matches ? 220 : 520;
  let W = 0, H = 0, stars = [];

  function resize() {
    const r = hero.getBoundingClientRect();
    W = Math.round(r.width * dpr); H = Math.round(r.height * dpr);
    canvas.width = buf.width = W; canvas.height = buf.height = H;
    stars = [];
    for (const L of LAYERS) for (let i = 0; i < count * L.n; i++) {
      const tint = Math.random();
      stars.push({
        x: Math.random() * W, y: Math.random() * H, s: (L.size * (.6 + Math.random() * .8)) * dpr, d: L.depth,
        a: .45 + Math.random() * .55, sp: .6 + Math.random() * 2.2, ph: Math.random() * 6.28,
        c: tint < .78 ? "236,233,228" : tint < .9 ? "150,215,255" : "255,150,215",
      });
    }
  }

  let burst = 0, nextBurst = 1.2, bands = [];
  function newBurst() {
    burst = .12 + Math.random() * .16;
    bands = Array.from({ length: 3 + (Math.random() * 5 | 0) }, () => ({
      y: Math.random() * H, h: (6 + Math.random() * 46) * dpr, dx: (Math.random() - .5) * 90 * dpr,
    }));
  }

  function draw(t) {
    const px = (pointer.x - .5) * -36 * dpr, py = (pointer.y - .5) * -22 * dpr;
    bctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      const tw = .55 + .45 * Math.sin(t * s.sp + s.ph);
      let x = (s.x + px * s.d) % W, y = (s.y + py * s.d) % H;
      if (x < 0) x += W; if (y < 0) y += H;
      bctx.fillStyle = `rgba(${s.c},${(s.a * tw).toFixed(3)})`;
      const streak = burst > 0 && s.d > .5 && Math.sin(s.ph * 13 + t) > .7 ? 14 * dpr : 0;
      bctx.fillRect(x, y, s.s + streak, s.s);
      if (s.d === 1 && tw > .9) {                 // a soft cross on the brightest near stars
        bctx.fillStyle = `rgba(${s.c},${(s.a * .18).toFixed(3)})`;
        bctx.fillRect(x - 3 * dpr, y + s.s / 2 - .5, 6 * dpr + s.s, 1);
        bctx.fillRect(x + s.s / 2 - .5, y - 3 * dpr, 1, 6 * dpr + s.s);
      }
    }
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(buf, 0, 0);
    if (burst <= 0) return;
    for (const b of bands) {                      // shifted bands with a colour split
      ctx.clearRect(0, b.y, W, b.h);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = .9; ctx.drawImage(buf, 0, b.y, W, b.h, b.dx, b.y, W, b.h);
      ctx.globalAlpha = .35;
      ctx.fillStyle = "rgba(120,220,255,.35)"; ctx.drawImage(buf, 0, b.y, W, b.h, b.dx + 4 * dpr, b.y, W, b.h);
      ctx.fillRect(0, b.y + b.h - 1, W, 1);
      ctx.globalAlpha = .12; ctx.fillStyle = "rgb(255,120,200)"; ctx.fillRect(b.dx > 0 ? b.dx : W + b.dx - 120 * dpr, b.y, 120 * dpr, b.h * .3);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    }
  }

  resize();
  addEventListener("resize", resize, { passive: true });
  if (still) { draw(0); return; }

  let visible = true, last = 0, raf = 0;
  const t0 = performance.now();
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return;                  // 30 fps
    const dt = Math.min((now - last) / 1000, .1);
    last = now;
    const t = (now - t0) / 1000;
    if (t > nextBurst) { newBurst(); nextBurst = t + 1.6 + Math.random() * 3.2; }
    burst -= dt;
    draw(t);
  }
  const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }).observe(hero);
  document.addEventListener("visibilitychange", start);
  start();
}
