// v3 home check: hero (WebGL glitch), mid-morph, sphere landed, full page, phone. node scripts/v3-shots.mjs
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const out = "shots/v3";
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const errors = [];

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => errors.push("desktop: " + e.message));
page.on("console", (m) => m.type() === "error" && errors.push("desktop console: " + m.text()));
await page.goto(SITE + "/", { waitUntil: "networkidle" });
await page.mouse.move(900, 400);
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/1-hero.png` });
const end = await page.evaluate(() => {
  const f = document.querySelector(".sphere").getBoundingClientRect();
  return f.top + scrollY + f.height / 2 - innerHeight / 2;
});
for (const [name, f] of [["2-morph-30", .3], ["3-morph-60", .6], ["4-landed", 1.02]]) {
  await page.evaluate((y) => scrollTo(0, y), Math.round(end * f));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${name}.png` });
}
await page.evaluate(() => scrollTo(0, 0));
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/5-full.png`, fullPage: true });

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
phone.on("pageerror", (e) => errors.push("phone: " + e.message));
await phone.goto(SITE + "/", { waitUntil: "networkidle" });
await phone.waitForTimeout(1200);
const hscroll = await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth);
await phone.screenshot({ path: `${out}/6-phone-full.png`, fullPage: true });

await browser.close();
console.log(JSON.stringify({ errors, hscroll }, null, 1));
