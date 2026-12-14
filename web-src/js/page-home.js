// Home: live block + research hook, board preview, try-it demo, post form, embers, smoke and the lazy 3D shackle.
import { $, boot, reduced } from "./lib/core.js";
import { liveBlock, research } from "./lib/live.js";
import { board } from "./lib/board.js";
import { demo } from "./lib/demo.js";
import { postForm } from "./lib/postform.js";
import { embers } from "./lib/embers.js";
import { smoke } from "./lib/smoke.js";

boot();
liveBlock();
research();
const b = board($("[data-board]"));
demo($("[data-demo]"));
postForm($("[data-post-form]"));
embers($("[data-embers]"));
smoke($("[data-smoke]"));
document.addEventListener("arrhon:slash", () => b?.load());

// WebGL only on large, fine-pointer screens without reduced motion; everyone else keeps the rendered still.
const wantsGL = () => !reduced() && matchMedia("(min-width: 1000px) and (pointer: fine)").matches && !navigator.connection?.saveData;
function lazyHero(force = false) {
  const host = $("[data-subject]");
  if (!host || (!force && !wantsGL())) return;
  import("./lib/hero3d.js").then((m) => m.mountHero(host)).catch(() => { /* the still stays */ });
}
if (new URLSearchParams(location.search).has("still")) lazyHero(true);
else if ("requestIdleCallback" in window) addEventListener("load", () => requestIdleCallback(() => lazyHero(), { timeout: 2500 }));
else addEventListener("load", () => setTimeout(() => lazyHero(), 1200));
