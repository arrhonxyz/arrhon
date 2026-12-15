// Home: glitch hero with depth of field, scroll morph head -> sphere, live block + research hook, board preview.
import { $, boot, reduced } from "./lib/core.js";
import { liveBlock, research } from "./lib/live.js";
import { board } from "./lib/board.js";
import { mountMorph } from "./lib/morph.js";

boot();
liveBlock();
research();
board($("[data-board]"));

const hero = $(".v3-hero");
const img = $("[data-head]");
const video = $("[data-sphere]");
const glitchCanvas = $("[data-glitch]");
const morphCanvas = $("[data-morph]");

if (reduced()) {
  // still images only: the head stays, the sphere shows its poster
  document.body.classList.add("still");
} else {
  // WebGL glitch only on large, fine-pointer screens; phones keep the CSS glitch on the image
  const wantsGL = matchMedia("(min-width: 1000px) and (pointer: fine)").matches && !navigator.connection?.saveData;
  const startGL = () => import("./lib/glitch.js").then((m) => m.mountGlitch(glitchCanvas, img, hero)).catch(() => {});
  if (wantsGL) {
    if (img.complete && img.naturalWidth) startGL(); else img.addEventListener("load", startGL, { once: true });
  }
  mountMorph({ canvas: morphCanvas, img, video, hero, glitch: glitchCanvas });
}
