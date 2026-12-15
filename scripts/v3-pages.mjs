// Full-page shots of every sub page at 1440 (and 390 with --phone). node scripts/v3-pages.mjs [--phone]
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const phone = process.argv.includes("--phone");
const out = "shots/v3/pages";
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
for (const p of ["bonds", "docs", "verify", "status", "manifesto", "admin", "404"]) {
  await page.goto(`${SITE}/${p === "404" ? "nope" : p}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${p}${phone ? "-390" : ""}.png`, fullPage: true });
}
await browser.close();
console.log(JSON.stringify({ errors }));
