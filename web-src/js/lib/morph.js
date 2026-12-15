// Scroll morph: the hero head breaks into its own pixels, they fly down and settle as the sphere
// in "The Pons problem", where the sphere video takes over. 2D canvas, drawn only while scrolling through.

const ease = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function sample(img, max) {
  const W = 120, H = Math.round(W * img.naturalHeight / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  const all = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = (j * W + i) * 4, r = d[k], g = d[k + 1], b = d[k + 2];
    if (r * .3 + g * .59 + b * .11 > 42) all.push({ u: (i + .5) / W, v: (j + .5) / H, r, g, b });
  }
  for (let i = all.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [all[i], all[j]] = [all[j], all[i]]; }
  const pts = all.slice(0, max);
  for (const p of pts) {
    // target: a point on a unit sphere, seen from the front (denser at the rim, like the wire sphere)
    const th = Math.random() * Math.PI * 2, z = Math.random() * 2 - 1, s = Math.sqrt(1 - z * z);
    p.tx = s * Math.cos(th); p.ty = z;
    p.delay = Math.random();
    p.jit = Math.random() - .5;
  }
  return { pts, cell: 1 / W };
}

export function mountMorph({ canvas, img, video, hero, glitch }) {
  const ctx = canvas.getContext("2d");
  const mobile = matchMedia("(max-width: 760px)").matches;
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  let data = null, raf = 0;

  const resize = () => {
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    draw();
  };

  function progress() {
    const fig = video.closest("figure").getBoundingClientRect();
    const end = fig.top + scrollY + fig.height / 2 - innerHeight / 2;
    return end > 0 ? clamp(scrollY / end) : 1;
  }

  function draw() {
    raf = 0;
    if (!data) return;
    const p = progress();
    const heroOp = 1 - smooth(.02, .16, p);
    hero.style.setProperty("--head-op", heroOp.toFixed(3));
    if (glitch) glitch.style.opacity = heroOp.toFixed(3);
    video.closest("figure").style.setProperty("--sphere-op", smooth(.82, 1, p).toFixed(3));
    if (p >= .995) { video.paused && video.play().catch(() => {}); }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (p <= .01 || p >= .995) return;

    const hr = img.getBoundingClientRect();
    const sr = video.getBoundingClientRect();
    const scx = sr.left + sr.width / 2, scy = sr.top + sr.height / 2, rad = Math.min(sr.width, sr.height) * .42;
    const fade = 1 - smooth(.86, 1, p);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const q of data.pts) {
      const t = ease(clamp((p - q.delay * .3) / .7));
      const x0 = hr.left + q.u * hr.width, y0 = hr.top + q.v * hr.height;
      const x1 = scx + q.tx * rad, y1 = scy + q.ty * rad;
      const glitchX = q.jit * 140 * Math.sin(Math.PI * t);
      const x = x0 + (x1 - x0) * t + glitchX, y = y0 + (y1 - y0) * t;
      const ink = t;                                   // colour fades to ink as it lands on the cream page
      const r = q.r + (20 - q.r) * ink, g = q.g + (20 - q.g) * ink, b = q.b + (22 - q.b) * ink;
      const size = (hr.width * data.cell * .85) * (1 - t) + 1.6 * t;
      ctx.globalAlpha = fade * (.55 + .45 * (1 - Math.abs(q.jit)));
      ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
      ctx.fillRect(x, y, size * (1 + Math.abs(glitchX) / 40), size);
    }
  }

  const request = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const ready = () => {
    data = sample(img, mobile ? 2200 : 5200);
    addEventListener("scroll", request, { passive: true });
    addEventListener("resize", resize, { passive: true });
    resize();
  };
  if (img.complete && img.naturalWidth) ready(); else img.addEventListener("load", ready, { once: true });

  // the sphere video only plays while on screen
  new IntersectionObserver(([e]) => { if (e.isIntersecting && progress() > .95) video.play().catch(() => {}); else video.pause(); }, { threshold: .2 }).observe(video);
}
