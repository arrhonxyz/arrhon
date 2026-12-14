// Renders the real three.js shackle (web-src/js/lib/hero3d.js) in headless Chromium and saves the frame as the
// hero still used on mobile, low-power and reduced-motion visits. Needs `npm start` running.
// node scripts/stills.mjs
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const OUT = "web-src/art/shackle-still.webp";
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
await page.goto(`${SITE}/?still=1`, { waitUntil: "load" });
await page.waitForFunction(() => document.documentElement.classList.contains("gl-on") && window.__arrhonStill, null, { timeout: 60_000 });
await page.waitForTimeout(2500);
const url = await page.evaluate(() => window.__arrhonStill());
const buf = Buffer.from(url.split(",")[1], "base64");
if (buf.length < 5000) throw new Error(`still looks empty (${buf.length} bytes)`);
fs.writeFileSync(OUT, buf);
console.log(`wrote ${OUT} (${(buf.length / 1024).toFixed(0)} KB)`);
await browser.close();
