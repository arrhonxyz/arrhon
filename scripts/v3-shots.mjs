// v3 home check: hero, head->sphere morph, sphere landed, sphere travelling to page 2, core, full page, phone.
// node scripts/v3-shots.mjs   (native scroll in headless; Lenis only smooths wheel input)
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const out = "shots/v3";
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const errors = [];

async function run(page, tag) {
  page.on("pageerror", (e) => errors.push(`${tag}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${tag} console: ${m.text()}`));
  await page.goto(SITE + "/", { waitUntil: "load", timeout: 60000 });
  await page.mouse.move(500, 380).catch(() => {});
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/${tag}-0-hero.png` });
  const y = await page.evaluate(() => {
    const at = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.top + scrollY + r.height / 2 - innerHeight / 2; };
    return { sphere: at(".sphere"), core: at(".crystal") };
  });
  const stops = [["1-morph", y.sphere * .45], ["2-landed", y.sphere + 2], ["3-travel", y.sphere + (y.core - y.sphere) * .5], ["4-core", y.core + 2]];
  for (const [name, pos] of stops) {
    await page.evaluate((v) => scrollTo(0, v), Math.round(pos));
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/${tag}-${name}.png` });
  }
  return page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
}

const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const hDesk = await run(desk, "d");
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const hPhone = await run(phone, "p");
await browser.close();
console.log(JSON.stringify({ errors, hscroll: { desk: hDesk, phone: hPhone } }, null, 1));
