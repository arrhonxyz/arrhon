// Side-by-side comparisons into shots/vs-nulith/ (local only, git-ignored: they contain third-party screenshots).
// node scripts/compare.mjs (after scripts/shots.mjs)
import fs from "node:fs";
import path from "node:path";
import { launch } from "./browser.mjs";

const pairs = [
  ["hero", "ref/hero-1440.jpg", "shots/home-hero-1440.png", "nulith.xyz hero (quality bar)", "Arrhon hero"],
  ["process", "ref/process-1440.jpg", "shots/home-1440.png", "nulith.xyz process + finale", "Arrhon full home (process near the end)"],
  ["layout-nyx", "ref/design-v2-nyx.jpg", "shots/home-1440.png", "V2 layout ref (NYX)", "Arrhon full home"],
];
const uri = (f) => `data:image/${path.extname(f) === ".png" ? "png" : "jpeg"};base64,${fs.readFileSync(f).toString("base64")}`;
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 2000, height: 1000 } });
for (const [name, a, b, la, lb] of pairs) {
  await page.setContent(`<body style="margin:0;background:#222;color:#ddd;font:14px sans-serif;display:flex;gap:16px;padding:16px;align-items:flex-start">
    <figure style="margin:0;flex:1"><figcaption>${la}</figcaption><img src="${uri(a)}" style="width:100%"></figure>
    <figure style="margin:0;flex:1"><figcaption>${lb}</figcaption><img src="${uri(b)}" style="width:100%"></figure></body>`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `shots/vs-nulith/${name}.png`, fullPage: true });
  console.log(`shots/vs-nulith/${name}.png`);
}
await browser.close();
