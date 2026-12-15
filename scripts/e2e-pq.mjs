// Click-through of the post-quantum release key against a running `npm start`:
// home #pq demo (key in the browser -> PQ bond on the fork -> sign -> tampered sig refused -> releasePQ -> replay
// refused), then the /app post form (PQ key on by default, key file offered, board tags the bond PQ, the old ECDSA
// release is refused for it). Writes docs/pq-demo.json. Exits 1 on any failure or console error.
import fs from "node:fs";
import { launch, SITE } from "./browser.mjs";

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
const results = [];
const ok = (name, pass, detail = "") => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`); };
const text = (sel) => page.locator(sel).first().innerText();
const api = async (p, body) => (await fetch(SITE + p, body ? { method: "POST", headers: { "content-type": "application/json", origin: SITE }, body: JSON.stringify(body) } : {})).json();

// wait for the fork
for (let i = 0; i < 240; i++) { const h = await api("/api/health").catch(() => ({})); if (h.fork === "ready") break; await new Promise((t) => setTimeout(t, 1000)); }

// ---------------------------------------------------------------- home demo
await page.goto(`${SITE}/#pq`);
const demo = "[data-pq-demo]";
const out = (k) => text(`${demo} [data-out="${k}"]`);
const msg = () => text(`${demo} [data-pq-msg]`);
const waitStep = (k) => page.waitForFunction((k) => document.querySelector(`[data-pq-step="${k}"]`).dataset.done || document.querySelector("[data-pq-msg]").classList.contains("err"), k, { timeout: 180_000 });

await page.click(`${demo} [data-pq="key"]`);
await waitStep("key");
ok("key made in the browser", /Key hash/i.test(await out("key")), (await out("key")).replace(/\s+/g, " "));
await page.click(`${demo} [data-pq="post"]`);
await waitStep("post");
const postOut = (await out("post")).replace(/\s+/g, " ");
ok("PQ bond posted on the fork, digests match", /Bond #\d+/i.test(postOut) && /same message/.test(postOut), postOut);
await page.click(`${demo} [data-pq="sign"]`);
await waitStep("sign");
const signOut = (await out("sign")).replace(/\s+/g, " ");
ok("signed in the browser, 2,144 bytes, verifies locally", /2,144 bytes/.test(signOut) && /Chains\s*67/i.test(signOut) && /Checks out here\s*yes/i.test(signOut), signOut);
await page.click(`${demo} [data-pq="forge"]`);
await page.waitForFunction(() => /Refused|Unexpected|refused/i.test(document.querySelector("[data-pq-msg]").textContent), null, { timeout: 120_000 });
ok("one flipped bit is refused on chain", /BadPQSignature/.test(await msg()), await msg());
await page.click(`${demo} [data-pq="send"]`);
await waitStep("send");
const sendOut = (await out("send")).replace(/\s+/g, " ");
ok("releasePQ verified on the fork, recipient paid", /Verified on chain\s*yes/i.test(sendOut) && /Recipient got\s*0\.0099 ETH/i.test(sendOut), sendOut);
await page.click(`${demo} [data-pq="replay"]`);
await page.waitForFunction(() => /NotHolding|Unexpected/.test(document.querySelector("[data-pq-msg]").textContent), null, { timeout: 120_000 });
ok("replay is refused", /NotHolding/.test(await msg()), await msg());
await page.locator("#pq").screenshot({ path: "shots/pq-home-1440.png" });

// numbers for the docs, read back from the API of the same run
const bondId = Number(/bond #(\d+)/i.exec(postOut)[1]);
const bond = await api(`/api/bonds/${bondId}`);
const trace = bond.lastTrace;
ok("API: bond released, PQ key recorded, nonce moved", bond.status === "released" && bond.pq && bond.pq.nonce === 1, bond.pq ? `key ${bond.pq.key.slice(0, 10)}…, nonce ${bond.pq.nonce}` : "no key");

// ---------------------------------------------------------------- /app post form: PQ on by default
await page.goto(`${SITE}/app#post`);
const form = "[data-post-form]";
ok("app form: PQ key checked by default", await page.locator(`${form} input[name=pq]`).isChecked());
await page.waitForFunction(() => document.querySelector("[data-post-form] input[name=token]").placeholder.startsWith("0x"), null, { timeout: 120_000 });
await page.click(`${form} button[type=submit]`);
await page.waitForFunction(() => /posted|refused|error|not/i.test(document.querySelector("[data-post-form] [data-msg]").textContent) && !/Posting/.test(document.querySelector("[data-post-form] [data-msg]").textContent), null, { timeout: 180_000 });
const formMsg = (await text(`${form} [data-msg]`)).replace(/\s+/g, " ");
ok("app form: posted with a release key and a key file link", /Release key/.test(formMsg) && (await page.locator(`${form} [data-msg] a[download]`).count()) === 1, formMsg);
const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`${form} [data-msg] a[download]`)]);
const file = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
ok("app form: key file holds the seed and the warning", /^0x[0-9a-f]{64}$/.test(file.seed) && /Keep it offline/.test(file.warning), dl.suggestedFilename());
const appId = Number(/Bond #(\d+)/.exec(formMsg)[1]);
const appBond = await api(`/api/bonds/${appId}`);
ok("app form: bond carries the key on chain", appBond.pq && appBond.pq.key === file.pqKey, `key ${appBond.pq?.key.slice(0, 10)}…`);
const oldPath = await api(`/api/bonds/${appId}/release`, {});
ok("old ECDSA release refused for a PQ bond", oldPath.released === false && /PQKeyRequired|TooEarly/.test(oldPath.reason?.name), oldPath.reason?.name);
await page.goto(`${SITE}/bonds`);
await page.waitForSelector(".pq-tag", { timeout: 60_000 });
ok("board tags PQ bonds", (await page.locator(".pq-tag").count()) >= 1);

// phone width: no horizontal scroll on the home section
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, bypassCSP: true });
const pp = await phone.newPage();
pp.on("console", (m) => m.type() === "error" && errors.push(`390 ${pp.url()}: ${m.text()}`));
await pp.goto(`${SITE}/#pq`);
await pp.locator("#pq").scrollIntoViewIfNeeded();
const sw = await pp.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
ok("390 px: no horizontal scroll", sw[0] <= sw[1], sw.join(" <= "));
await pp.locator("#pq").screenshot({ path: "shots/pq-home-390.png" });

ok("0 console errors", errors.length === 0, errors.join(" | "));
fs.writeFileSync("docs/pq-demo.json", JSON.stringify({
  ranAt: new Date().toISOString(), network: "local anvil fork of Robinhood Chain (chain 4663)", bond: bondId, coin: bond.symbol,
  releasePQ: { tx: trace?.tx, gasUsed: trace?.gasUsed, calldataBytes: trace?.calldataBytes, signatureBytes: trace?.signatureBytes, submitter: trace?.submitter, recipientGot: trace?.recipientGot },
  results,
}, null, 2) + "\n");
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
