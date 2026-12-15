// npm start: read-only mainnet proxy (:5502) -> anvil fork (:5501) -> deploy Arrhon on the fork -> site + API (:5500).
// The site is static (web/ before launch, web-launched/ after the admin flips Launched); everything dynamic is /api/*.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { CONFIG, ROOT } from "./server/env.mjs";
import { startProxy } from "./server/proxy.mjs";
import { startAnvil, stopAnvil, deploy, forkState, pickDemoCoins, STALE_FORK } from "./server/fork.mjs";
import { listBonds, getBond, postBond, moveBag, checkBond, releaseBond, pqDemoPost, pqRelease, UserError } from "./server/bonds.mjs";

// GET /api/bonds costs ~5 fork calls per bond: share one in-flight read and reuse it for 2 s (AUDIT 2 A-5)
const bondsCache = { at: 0, p: null };
function cachedBonds() {
  if (bondsCache.p && Date.now() - bondsCache.at < 2000) return bondsCache.p;
  bondsCache.at = Date.now();
  const p = listBonds().catch((e) => { if (bondsCache.p === p) bondsCache.p = null; throw e; });
  bondsCache.p = p;
  return p;
}
import { computeResearch, readResearch, writeResearch } from "./server/research.mjs";
import { createAdmin } from "./server/admin.mjs";
import { live, fork } from "./server/chain.mjs";
import { createLimiter } from "./server/limit.mjs";

const log = (m) => console.log(`[arrhon] ${new Date().toISOString()} ${m}`);
const admin = createAdmin({ dataDir: CONFIG.dataDir });
const writeLimit = createLimiter({ max: 30, windowMs: 10 * 60_000 });
const RESEARCH_TTL_MS = 30 * 60_000;
const sources = {
  ponsApi: { lastOkAt: null, error: null },
  liveRpc: { lastOkAt: null, error: null, block: null },
  research: { running: false, error: null },
  proxy: null,
};

// ------------------------------------------------------------------ background data
async function refreshResearch() {
  if (sources.research.running) return;
  sources.research.running = true;
  try {
    const r = await computeResearch({ sample: 200 });
    writeResearch(r);
    sources.research.error = null;
    sources.ponsApi = { lastOkAt: new Date().toISOString(), error: null };
    log(`research: ${r.pctSold1h}% of ${r.devsWithBag} dev bags sold within 1h`);
  } catch (e) {
    sources.research.error = String(e.message || e);
    sources.ponsApi.error = sources.research.error;
    log("research failed: " + sources.research.error);
  } finally {
    sources.research.running = false;
  }
}

let blockCache = { at: 0, value: null };
async function liveBlock() {
  if (Date.now() - blockCache.at < 2500 && blockCache.value) return blockCache.value;
  try {
    const b = await live.call("eth_getBlockByNumber", ["latest", false]);
    blockCache = { at: Date.now(), value: { number: Number(b.number), timestamp: Number(b.timestamp), hash: b.hash } };
    sources.liveRpc = { lastOkAt: new Date().toISOString(), error: null, block: blockCache.value.number };
  } catch (e) {
    sources.liveRpc.error = String(e.message || e);
    if (!blockCache.value) throw e;
  }
  return blockCache.value;
}

// single flight + cache: 10 min for a good list, 1 min for an empty or failed one (no amplification of Pons/RPC reads)
let demoCoins = { at: 0, list: [], ttl: 0, inflight: null };
async function getDemoCoins() {
  if (Date.now() - demoCoins.at < demoCoins.ttl) return demoCoins.list;
  demoCoins.inflight ||= pickDemoCoins(4)
    .then((list) => list.map((c) => ({ token: c.token, symbol: c.symbol, name: c.name, dev: c.dev, stage: c.stage, route: c.route, createdAt: c.createdAt })))
    .catch((e) => { log("demo coins failed: " + (e.message || e)); return []; })
    .then((list) => { demoCoins = { at: Date.now(), list, ttl: list.length ? 10 * 60_000 : 60_000, inflight: null }; return list; });
  return demoCoins.inflight;
}

// The public Robinhood Chain RPC is not an archive node: a few minutes after the fork block it stops serving that
// block's state, and anvil can no longer read any slot it has not cached yet (every write then fails with
// "historical state ... is not available"). On that error the fork is re-created at the latest block: the contracts
// are redeployed and the board re-seeded. Fork bonds do not survive this; it is a demo fork. (AUDIT 2 F5)
const STALE = STALE_FORK;
function isStaleFork(e) {
  for (let x = e, i = 0; x && i < 4; x = x.cause, i++) {
    if (STALE.test(String(x.message || "")) || STALE.test(JSON.stringify(x.detail || x.data || ""))) return true;
  }
  return false;
}
let refreshing = null;
function refreshFork() {
  if (refreshing || CONFIG.noFork || forkState.status !== "ready") return refreshing;
  refreshing = (async () => {
    forkState.status = "refreshing";
    log("fork state aged out upstream: re-forking at the latest block");
    await fork.call("anvil_reset", [{ forking: { jsonRpcUrl: CONFIG.proxyUrl } }]);
    forkState.forkBlock = Number(await fork.call("eth_blockNumber"));
    forkState.startedAt = new Date().toISOString();
    forkState.seeded = [];
    forkState.error = null;
    demoCoins = { at: 0, list: [], ttl: 0, inflight: null };
    bondsCache.p = null;
    const d = await deploy();
    forkState.status = "ready";
    log(`re-forked at block ${forkState.forkBlock}, redeployed: bond ${d.bond}`);
    await seedBonds();
  })()
    .catch((e) => { forkState.status = "error"; forkState.error = String(e.message || e); log("re-fork failed: " + forkState.error); })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function bootFork() {
  if (CONFIG.noFork) {
    forkState.status = "disabled";
    return;
  }
  try {
    sources.proxy = (await startProxy()).stats;
    log(`read-only mainnet proxy on :${CONFIG.proxyPort}`);
    await startAnvil();
    log(`anvil fork on :${CONFIG.anvilPort} at block ${forkState.forkBlock}`);
    const d = await deploy();
    forkState.status = "ready";
    log(`deployed on the fork: bond ${d.bond}, burner ${d.burner}, reserve ${d.reserve}`);
    await seedBonds();
  } catch (e) {
    forkState.status = "error";
    forkState.error = String(e.message || e);
    log("fork boot failed: " + forkState.error);
  }
}

/** Seed the board: real recent Pons coins, bonds posted by their real deployers (impersonated on the fork only). */
async function seedBonds() {
  try {
    const coins = await getDemoCoins();
    const plan = [{ eth: "0.5", pct: 100, days: 3 }, { eth: "1.2", pct: 60, days: 7 }, { eth: "0.25", pct: 80, days: 14 }];
    const now = Number((await fork.call("eth_getBlockByNumber", ["latest", false])).timestamp);
    for (let i = 0; i < Math.min(plan.length, coins.length); i++) {
      const r = await postBond({ token: coins[i].token, eth: plan[i].eth, pledgePct: plan[i].pct, unlockAt: now + plan[i].days * 86400 });
      forkState.seeded.push({ id: r.id, symbol: coins[i].symbol });
    }
    log(`seeded ${forkState.seeded.length} demo bonds`);
  } catch (e) {
    log("seeding failed: " + (e.message || e));
  }
}

// ------------------------------------------------------------------ http helpers
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".sol": "text/plain; charset=utf-8", ".xml": "application/xml",
};
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function json(res, status, body, extra = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...SECURITY_HEADERS, ...extra });
  res.end(JSON.stringify(body));
}

async function readJson(req, max = 8192) {
  if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new UserError("send Content-Type: application/json", 415);
  let size = 0;
  const parts = [];
  for await (const d of req) {
    size += d.length;
    if (size > max) throw new UserError("body too large", 413);
    parts.push(d);
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString() || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new UserError("body must be a JSON object");
  }
}

const ipOf = (req) => req.socket.remoteAddress || "?";
// DNS-rebinding guard: only answer for the hosts this server is meant to be reached by (ALLOWED_HOSTS adds more)
const ALLOWED_HOSTS = new Set([`127.0.0.1:${CONFIG.sitePort}`, `localhost:${CONFIG.sitePort}`, ...(process.env.ALLOWED_HOSTS || "").split(",").map((h) => h.trim()).filter(Boolean)]);
const hostOk = (req) => ALLOWED_HOSTS.has(String(req.headers.host || "").toLowerCase());
const hostOnly = (u) => { try { return new URL(u).host; } catch { return "?"; } };
const clean = (e) => (e ? String(e).replace(/https?:\/\/[^\s"')]+/g,(u) => hostOnly(u)).slice(0, 200) : e);
const sameOrigin = (req) => {
  const o = req.headers.origin;
  return !o || o === `http://${req.headers.host}` || o === `https://${req.headers.host}`;
};

function serveStatic(req, res, pathname) {
  const dir = admin.read().launched ? CONFIG.webLaunchedDir : CONFIG.webDir;
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return json(res, 400, { ok: false, error: "bad path" });
  }
  if (rel === "/") rel = "/index.html";
  else if (!path.extname(rel)) rel = rel.replace(/\/$/, "") + ".html";
  const file = path.normalize(path.join(dir, rel));
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    const nf = path.join(dir, "404.html");
    res.writeHead(404, { "content-type": TYPES[".html"], ...SECURITY_HEADERS });
    return res.end(fs.existsSync(nf) ? fs.readFileSync(nf) : "not found");
  }
  const ext = path.extname(file);
  const immutable = /\/(assets|art|fonts)\//.test(rel);
  res.writeHead(200, {
    "content-type": TYPES[ext] || "application/octet-stream",
    "cache-control": immutable ? "public, max-age=604800" : "no-cache",
    ...SECURITY_HEADERS,
  });
  fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

// ------------------------------------------------------------------ routes
const forkReady = () => {
  if (forkState.status !== "ready") throw new UserError(`the local fork is ${forkState.status}${forkState.error ? ": " + clean(forkState.error) : ""}`, 503);
};
const idOf = (s) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0 || n > 1e9) throw new UserError("bad bond id", 400);
  return n;
};

async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const write = m === "POST";
  if (write) {
    if (!sameOrigin(req)) throw new UserError("cross-origin writes are refused", 403);
    if (!p.startsWith("/api/admin/") && !writeLimit.take(ipOf(req))) throw new UserError("too many requests, try again in a few minutes", 429);
  }

  if (m === "GET" && p === "/api/health") return json(res, 200, { ok: true, fork: forkState.status });
  if (m === "GET" && p === "/api/config") {
    const c = admin.read();
    return json(res, 200, c.launched ? { launched: true, ca: c.ca, buyUrl: c.buyUrl, x: c.x, github: c.github } : { launched: false, x: c.x, github: c.github });
  }
  if (m === "GET" && p === "/api/live-block") return json(res, 200, { ...(await liveBlock()), chainId: CONFIG.chainId, source: "Robinhood Chain RPC" });
  if (m === "GET" && p === "/api/research") {
    const r = readResearch();
    if (!r) return json(res, 503, { ok: false, error: "research is being computed, try again in a minute" });
    return json(res, 200, r);
  }
  if (m === "GET" && p === "/api/status") return json(res, 200, await statusReport());
  if (m === "GET" && p === "/api/verify") return json(res, 200, verifyReport());
  if (m === "GET" && p === "/api/demo-coins") {
    forkReady();
    return json(res, 200, { network: "local fork demo", coins: await getDemoCoins() });
  }
  if (m === "GET" && p === "/api/bonds") {
    forkReady();
    return json(res, 200, await cachedBonds());
  }
  // any bond write drops the board cache once it has answered, so the next read sees it
  if (m === "POST" && p.startsWith("/api/bonds")) res.on("finish", () => { bondsCache.p = null; });
  let mm;
  if (m === "GET" && (mm = /^\/api\/bonds\/(\d+)$/.exec(p))) {
    forkReady();
    return json(res, 200, await getBond(idOf(mm[1])));
  }
  if (m === "POST" && p === "/api/bonds") {
    forkReady();
    return json(res, 200, await postBond(await readJson(req)));
  }
  if (m === "POST" && (mm = /^\/api\/bonds\/(\d+)\/(move|check|release)$/.exec(p))) {
    forkReady();
    const id = idOf(mm[1]);
    const body = await readJson(req);
    if (mm[2] === "move") return json(res, 200, await moveBag(id, body.pct === undefined ? 25 : body.pct));
    if (mm[2] === "check") return json(res, 200, await checkBond(id));
    return json(res, 200, await releaseBond(id));
  }

  // post-quantum release key demo (home page): the browser holds the WOTS+ seed, the server only relays to the fork
  if (m === "POST" && p.startsWith("/api/pq/")) res.on("finish", () => { bondsCache.p = null; });
  if (m === "POST" && p === "/api/pq/post") {
    forkReady();
    return json(res, 200, await pqDemoPost(await readJson(req, 2048), getDemoCoins));
  }
  if (m === "POST" && (mm = /^\/api\/pq\/release\/(\d+)$/.exec(p))) {
    forkReady();
    return json(res, 200, await pqRelease(idOf(mm[1]), await readJson(req, 16384)));
  }

  // admin
  if (m === "GET" && p === "/api/admin/session") return json(res, 200, { configured: admin.configured(), loggedIn: admin.valid(req.headers.cookie), config: admin.valid(req.headers.cookie) ? admin.read() : null });
  if (m === "POST" && p === "/api/admin/login") {
    const body = await readJson(req, 1024);
    const r = await admin.login(ipOf(req), body.password);
    return json(res, r.status, r.body, r.setCookie ? { "set-cookie": r.setCookie } : {});
  }
  if (m === "POST" && p === "/api/admin/logout") {
    const r = admin.logout();
    return json(res, r.status, r.body, { "set-cookie": r.setCookie });
  }
  if (m === "POST" && p === "/api/admin/config") {
    const r = admin.update(req.headers.cookie, await readJson(req));
    return json(res, r.status, r.body);
  }
  throw new UserError("no such API route", 404);
}

async function statusReport() {
  const r = readResearch();
  let forkBlock = null;
  try {
    if (forkState.status === "ready") forkBlock = Number(await fork.call("eth_blockNumber"));
  } catch {
    /* reported through forkState */
  }
  await liveBlock().catch(() => null);
  return {
    now: new Date().toISOString(),
    sources: [
      { name: "Robinhood Chain RPC (read-only)", url: hostOnly(CONFIG.liveRpc), ok: !sources.liveRpc.error, lastOkAt: sources.liveRpc.lastOkAt, detail: sources.liveRpc.block ? `block ${sources.liveRpc.block}` : null, error: clean(sources.liveRpc.error) },
      { name: "Pons API (read-only)", url: hostOnly(CONFIG.ponsApi), ok: !sources.ponsApi.error, lastOkAt: sources.ponsApi.lastOkAt || r?.computedAt || null, detail: null, error: clean(sources.ponsApi.error) },
      { name: "Dev-sell research cache", url: "/api/research", ok: Boolean(r) && !sources.research.error, lastOkAt: r?.computedAt || null, detail: r ? `${r.launchesScanned} launches, ${r.errors} errors${sources.research.running ? ", refreshing" : ""}` : "computing", error: clean(sources.research.error) },
      { name: "Read-only mainnet proxy", url: `127.0.0.1:${CONFIG.proxyPort}`, ok: Boolean(sources.proxy) && !sources.proxy?.lastError, lastOkAt: sources.proxy?.lastOkAt || null, detail: sources.proxy ? `${sources.proxy.requests} requests, ${sources.proxy.refused} refused` : "not running", error: clean(sources.proxy?.lastError) || null },
      { name: "Local anvil fork", url: `127.0.0.1:${CONFIG.anvilPort}`, ok: forkState.status === "ready", lastOkAt: forkState.startedAt, detail: `${forkState.status}${forkBlock ? `, block ${forkBlock} (forked at ${forkState.forkBlock})` : ""}`, error: forkState.error && forkState.status !== "ready" ? clean(forkState.error) : null },
    ],
    deployment: forkState.deployment,
  };
}

function verifyReport() {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
  const src = path.join(ROOT, "contracts", "src");
  return {
    forge: read(path.join(ROOT, "docs", "forge-test.txt")),
    forgeRanAt: fs.existsSync(path.join(ROOT, "docs", "forge-test.txt")) ? fs.statSync(path.join(ROOT, "docs", "forge-test.txt")).mtime.toISOString() : null,
    gas: read(path.join(ROOT, "docs", "gas.txt")),
    contracts: fs.readdirSync(src).filter((f) => f.endsWith(".sol")).map((f) => ({ name: f, source: fs.readFileSync(path.join(src, f), "utf8") })),
    deployment: forkState.deployment,
    note: "Contracts are deployed on a local anvil fork of Robinhood Chain only. Nothing is deployed on Robinhood Chain itself.",
  };
}

// ------------------------------------------------------------------ server
const server = http.createServer(async (req, res) => {
  if (!hostOk(req)) {
    res.writeHead(421, { "content-type": "text/plain" });
    return res.end("unknown host");
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { ok: false, error: "method not allowed" });
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (isStaleFork(e)) {
      refreshFork();
      if (!res.headersSent) json(res, 503, { ok: false, error: "the local fork had aged past what the public RPC still serves; it is re-forking at the latest block now (about 20 s). Try again shortly." });
      return;
    }
    const status = e.status || 500;
    if (status >= 500 && !(e instanceof UserError)) log(`error ${req.method} ${url.pathname}: ${e.stack || e}`);
    if (!res.headersSent) json(res, status, { ok: false, error: status >= 500 && !(e instanceof UserError) ? "internal error" : e.message, ...(e.detail ? { detail: e.detail } : {}) });
  }
});

server.listen(CONFIG.sitePort, CONFIG.host, () => log(`site on http://${CONFIG.host}:${CONFIG.sitePort}`));
process.on("SIGINT", () => { stopAnvil(); process.exit(0); });
process.on("SIGTERM", () => { stopAnvil(); process.exit(0); });
process.on("exit", () => stopAnvil());
process.on("unhandledRejection", (e) => log("unhandled rejection: " + (e?.stack || e)));

const cached = readResearch();
if (!cached || Date.now() - Date.parse(cached.computedAt) > RESEARCH_TTL_MS) refreshResearch();
setInterval(refreshResearch, RESEARCH_TTL_MS).unref();
bootFork();
