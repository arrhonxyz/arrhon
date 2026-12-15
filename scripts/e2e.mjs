// Outsider click-through against a running `npm start`: the try-it demo end to end on the fork (post, refused slash,
// move, slash), the POST A BOND form, the board's Check now, /status, /verify, /admin (wrong password) and every
// internal link on every page. Exits 1 on any failure or console error. node scripts/e2e.mjs
import { launch, SITE } from "./browser.mjs";

const browser = await launch();
// bypassCSP: the site CSP has no unsafe-eval, which Playwright polling needs; the site itself is unchanged
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
const results = [];
const ok = (name, pass, detail = "") => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`); };
const text = (sel) => page.locator(sel).first().innerText();

// 1. demo on /app
await page.goto(`${SITE}/app`);
await page.waitForFunction(() => !document.querySelector("[data-post]").disabled, null, { timeout: 120_000 });
await page.click("[data-post]");
await page.waitForFunction(() => /posted/.test(document.querySelector("[data-demo] [data-msg]").textContent) || document.querySelector("[data-demo] [data-msg]").classList.contains("err"), null, { timeout: 120_000 });
ok("demo post", /posted/.test(await text("[data-demo] [data-msg]")), await text("[data-demo] [data-msg]"));
await page.click("[data-slash]");
await page.waitForFunction(() => /refused|slashed|Slashed/i.test(document.querySelector("[data-demo] [data-msg]").textContent), null, { timeout: 120_000 });
ok("slash refused while holding", /refused/.test(await text("[data-demo] [data-msg]")), await text("[data-demo] [data-msg]"));
await page.click("[data-move]");
await page.waitForFunction(() => /tripwire is live/.test(document.querySelector("[data-demo] [data-msg]").textContent) || document.querySelector("[data-demo] [data-msg]").classList.contains("err"), null, { timeout: 120_000 });
ok("move the bag", /tripwire is live/.test(await text("[data-demo] [data-msg]")), await text("[data-demo] [data-msg]"));
await page.click("[data-slash]");
await page.waitForFunction(() => /^Slashed/.test(document.querySelector("[data-demo] [data-msg]").textContent) || document.querySelector("[data-demo] [data-msg]").classList.contains("err"), null, { timeout: 180_000 });
ok("slash buys and burns", /^Slashed/.test(await text("[data-demo] [data-msg]")), await text('[data-t="burn"]'));

// 2. post form (lives on /app since the v3 home)
await page.goto(`${SITE}/app#post`);
await page.waitForFunction(() => document.querySelectorAll("#recent-coins option").length > 0, null, { timeout: 60_000 });
await page.fill("#f-eth", "0.2");
await page.click("[data-post-form] button[type=submit]");
await page.waitForFunction(() => /posted|Error|error|not|must/i.test(document.querySelector("[data-post-form] [data-msg]").textContent), null, { timeout: 120_000 });
ok("post form", /posted on the fork/.test(await text("[data-post-form] [data-msg]")), await text("[data-post-form] [data-msg]"));
await page.fill("#f-token", "0x1234");
await page.click("[data-post-form] button[type=submit]");
ok("post form rejects bad CA", /40 hex/.test(await text("[data-post-form] [data-msg]")));

// 3. board check on /bonds
await page.goto(`${SITE}/bonds`);
await page.waitForSelector("button.chk:not([disabled])", { timeout: 60_000 });
await page.click("button.chk:not([disabled])");
await page.waitForFunction(() => /holds|slashed/.test(document.querySelector("[data-board] [data-msg]").textContent), null, { timeout: 120_000 });
ok("board check now", true, await text("[data-board] [data-msg]"));

// 4. status / verify / admin
await page.goto(`${SITE}/status`);
await page.waitForFunction(() => document.querySelectorAll("[data-status-rows] tr").length >= 5, null, { timeout: 30_000 });
ok("status lists 5 sources", true, (await page.locator("[data-status-rows] .pill").allInnerTexts()).join(","));
await page.goto(`${SITE}/verify`);
await page.waitForFunction(() => /tests passed/.test(document.querySelector("[data-forge]").textContent), null, { timeout: 30_000 });
ok("verify shows forge output", true, (await text("[data-forge]")).split("\n").filter((l) => /tests passed/.test(l)).pop());
await page.goto(`${SITE}/admin`);
await page.waitForSelector("[data-login]:not([hidden])", { timeout: 15_000 }).catch(() => {});
if (await page.locator("[data-login]:not([hidden])").count()) {
  await page.fill("#a-pw", "definitely-wrong");
  await page.click("[data-login] button[type=submit]");
  await page.waitForFunction(() => document.querySelector("[data-msg]").textContent.length > 0, null, { timeout: 15_000 });
  ok("admin wrong password refused", /wrong password|too many/.test(await text("main [data-msg]")), await text("main [data-msg]"));
} else ok("admin login form shown", false, await text("main [data-msg]"));

// 5. every internal link resolves (wrong-password 401 above is expected and not a console error we care about)
errors.splice(0, errors.length, ...errors.filter((e) => !/status of 401/.test(e)));
const links = new Set();
const anchors = new Set();
for (const p of ["/", "/app", "/bonds", "/verify", "/status", "/docs", "/manifesto", "/admin", "/nope-404"]) {
  await page.goto(SITE + p);
  for (const href of await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")))) {
    if (href.startsWith("/")) links.add(href.split("#")[0] || "/");
    if (/^\/[^#]*#./.test(href)) anchors.add(href);
    else if (href.startsWith("#") && href.length > 1) anchors.add(p + href);
  }
}
for (const l of links) {
  const r = await page.request.get(SITE + l);
  ok(`link ${l}`, r.status() === 200, String(r.status()));
}
// every in-page anchor (/#x, /app#post, #main) points at an element that exists
for (const a of anchors) {
  const [path, id] = a.split("#");
  await page.goto(SITE + (path || "/"));
  ok(`anchor ${a}`, (await page.locator(`[id="${id}"]`).count()) === 1);
}
// the deliberate /nope-404 visit logs its own 404 status; anything else counts
const real = errors.filter((e) => !(/\/nope-404: .*status of 404/.test(e)));
ok("no console errors", real.length === 0, real.join(" | "));
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
