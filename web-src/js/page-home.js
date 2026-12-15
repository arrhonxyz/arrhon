// Home: Lenis smooth scroll + GSAP ScrollTrigger drive one persistent WebGL scene (scene.js):
// glitch head with depth of field (page 0) -> its points become the sphere (page 1) -> liquid sphere (page 2).
// Live block + research hook and the board preview are plain DOM. Reduced motion / no WebGL: still image + video.
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { $, boot, reduced } from "./lib/core.js";
import { liveBlock, research } from "./lib/live.js";
import { board } from "./lib/board.js";
import { mountStars } from "./lib/stars.js";
import { pqDemo } from "./lib/pq.js";

boot();
liveBlock();
research();
board($("[data-board]"));
pqDemo($("[data-pq-demo]"));

const video = $("[data-sphere]");
const anchors = {
  head: $('[data-anchor="head"]'), sphere: $('[data-anchor="sphere"]'), core: $('[data-anchor="core"]'),
  steps: $('[data-anchor="steps"]'), problem: $(".v3-problem"), title: $("#steps-h"), video,
};

// the sphere video plays only while it is on screen
new IntersectionObserver(([e]) => (e.isIntersecting ? video.play().catch(() => {}) : video.pause()), { threshold: .15 }).observe(video);

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

// smoothed pointer position over the hero (0..1); only the background reads it
const pointer = { x: .5, y: .5 };

if (reduced()) {
  document.body.classList.add("still");
  mountStars($("[data-stars]"), $(".v3-hero"), pointer, { still: true });
} else {
  gsap.registerPlugin(ScrollTrigger);

  // smooth scroll on fine pointers only; touch keeps native scrolling
  if (matchMedia("(pointer: fine)").matches) {
    const lenis = new Lenis({ lerp: .1, anchors: true });
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }

  // the hero background (light + dot field) follows the pointer; the art and the 3D scene do not
  const hero = $(".v3-hero");
  if (matchMedia("(pointer: fine)").matches) {
    const m = pointer; m.tx = .5; m.ty = .5;
    hero.addEventListener("pointermove", (e) => { const r = hero.getBoundingClientRect(); m.tx = (e.clientX - r.left) / r.width; m.ty = (e.clientY - r.top) / r.height; }, { passive: true });
    gsap.ticker.add(() => {
      if (Math.abs(m.tx - m.x) + Math.abs(m.ty - m.y) < .0005) return;
      m.x += (m.tx - m.x) * .08; m.y += (m.ty - m.y) * .08;
      hero.style.setProperty("--mx", `${(m.x * 100).toFixed(2)}%`);
      hero.style.setProperty("--my", `${(m.y * 100).toFixed(2)}%`);
      hero.style.setProperty("--px", `${((m.x - .5) * -24).toFixed(1)}px`);
      hero.style.setProperty("--py", `${((m.y - .5) * -16).toFixed(1)}px`);
    });
  }

  mountStars($("[data-stars]"), hero, pointer);

  // one orchestrated intro: the hero copy settles in
  gsap.from(".v3-hero .copy > *", { y: 26, opacity: 0, duration: 1.1, stagger: .08, ease: "expo.out", delay: .15 });

  const state = { morph: 0, travel: 0, leave: 0, active: true, dirty: true };
  const set = (k) => (self) => { state[k] = self.progress; state.dirty = true; };
  ScrollTrigger.create({ trigger: ".v3-problem", start: "top bottom", endTrigger: ".sphere", end: "center center", onUpdate: set("morph") });
  ScrollTrigger.create({ trigger: ".sphere", start: "center center", endTrigger: ".crystal", end: "center center", onUpdate: set("travel") });
  ScrollTrigger.create({ trigger: ".crystal", start: "center center", end: "bottom top", onUpdate: set("leave") });
  ScrollTrigger.create({ trigger: ".v3-hero", start: "top top", endTrigger: ".v3-steps", end: "bottom top", onToggle: (self) => { state.active = self.isActive; state.dirty = true; } });

  const img = $("[data-head]");
  const start = () => import("./lib/scene.js")
    .then((m) => m.mountScene({ canvas: $("[data-scene]"), img, anchors, state }))
    .catch((e) => { console.warn("arrhon scene off:", e?.message || e); document.documentElement.classList.remove("gl-on"); });
  if (webglOK()) {
    if (img.complete && img.naturalWidth) start(); else img.addEventListener("load", start, { once: true });
  }
  addEventListener("load", () => ScrollTrigger.refresh());
}
