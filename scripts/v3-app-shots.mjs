// v3 dashboard check: /app at 1440 and 390, then runs the guided demo (post, slash refused, move, slash). node scripts/v3-app-shots.mjs
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const out = "shots/v3";
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
await page.goto(SITE + "/app", { waitUntil: "networkidle" });
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/app-1.png`, fullPage: true });

const msg = () => page.locator("[data-demo] [data-msg]").textContent();
const steps = [];
await page.waitForSelector("[data-post]:not([disabled])", { timeout: 60000 });
await page.click("[data-post]");
await page.waitForSelector("[data-move]:not([disabled])", { timeout: 90000 });
steps.push("post: " + await msg());
await page.click("[data-slash]");
await page.waitForTimeout(4000);
steps.push("slash early: " + await msg());
await page.click("[data-move]");
await page.waitForSelector('[data-step="2"].done', { timeout: 90000 });
steps.push("move: " + await msg());
await page.click("[data-slash]");
await page.waitForSelector('[data-step="3"].burnt', { timeout: 90000 });
steps.push("slash: " + await msg());
await page.click('[data-filter-btn="slashed"]');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/app-2-after-demo.png` });

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
phone.on("pageerror", (e) => errors.push("phone: " + e.message));
await phone.goto(SITE + "/app", { waitUntil: "networkidle" });
await phone.waitForTimeout(2000);
const hscroll = await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth);
await phone.screenshot({ path: `${out}/app-phone.png`, fullPage: true });
await browser.close();
console.log(JSON.stringify({ errors, hscroll, steps }, null, 1));
