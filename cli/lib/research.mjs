// Live Pons research (read-only, aggregate only): of the newest Pons launches that are at least 25 h old, how many
// dev wallets sold (or moved) their bag within 1 h and 24 h of launch, and the median time to the first sale.
// Sources: Pons API /launches?sort=newest (deployer, launchedBlock, createdAt, curve) + Robinhood Chain eth_getLogs
// (ERC-20 Transfer events to and from the deployer) + block timestamps. Shared by the website server and the CLI.
import { createRpc, padAddr, toHex, TRANSFER_TOPIC } from "./rpc.mjs";

export const DEFAULT_RPC = "https://rpc.mainnet.chain.robinhood.com";
export const DEFAULT_PONS_API = "https://ponsfamily.com/api";
// Where a sale lands: the coin's Pons curve, or the Uniswap v4 PoolManager (UniversalRouter.poolManager() on 4663).
export const POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const BURN_SINKS = new Set(["0x000000000000000000000000000000000000dead", "0x0000000000000000000000000000000000000000"]);
const HOUR = 3600;
const MIN_AGE = 25 * HOUR; // every sampled launch has a full 24 h window behind it
const BLOCKS_PER_SEC_GUESS = 12; // upper bound (measured ~9.3/s); the exact window is cut by block timestamps
const CONCURRENCY = 6;

export const METHOD =
  "Newest Pons launches older than 25 h (Pons API). For each, ERC-20 Transfer logs to and from the deployer wallet in the first 24 h (Robinhood Chain RPC). 'Sold' = a transfer from the deployer to the coin's Pons curve or to the Uniswap v4 PoolManager. 'Moved' = sold or sent to any other wallet (burns to 0xdead are not counted). Devs who never held the coin are left out of the percentages.";

/** Classifies a transfer out of the dev wallet: "sell" (to the curve or the v4 pool), "burn" or "send". */
export function classifyOut(to, curve) {
  const t = to.toLowerCase();
  if (BURN_SINKS.has(t)) return "burn";
  if (t === POOL_MANAGER || (curve && t === curve.toLowerCase())) return "sell";
  return "send";
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** rows: [{ hadBag, firstSellSec, firstMoveSec }] -> the published aggregate. */
export function summarize(rows) {
  const withBag = rows.filter((r) => r.hadBag);
  const within = (key, limit) => withBag.filter((r) => r[key] !== null && r[key] <= limit).length;
  const pct = (n) => (withBag.length ? Math.round((1000 * n) / withBag.length) / 10 : null);
  const sold1h = within("firstSellSec", HOUR);
  const sold24h = within("firstSellSec", 24 * HOUR);
  const moved1h = within("firstMoveSec", HOUR);
  const moved24h = within("firstMoveSec", 24 * HOUR);
  return {
    launchesScanned: rows.length,
    devsWithBag: withBag.length,
    devsWithoutBag: rows.length - withBag.length,
    sold1h,
    sold24h,
    pctSold1h: pct(sold1h),
    pctSold24h: pct(sold24h),
    medianSecondsToFirstSell: median(withBag.map((r) => r.firstSellSec).filter((t) => t !== null)),
    moved1h,
    moved24h,
    pctMoved1h: pct(moved1h),
    pctMoved24h: pct(moved24h),
  };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]).catch((e) => ({ error: String(e.message || e) }));
    }
  }));
  return out;
}

export function createResearch({ rpcUrl = DEFAULT_RPC, ponsApi = DEFAULT_PONS_API } = {}) {
  const rpc = createRpc(rpcUrl, { readOnly: true });

  async function ponsPage(cursor) {
    const url = `${ponsApi}/launches?sort=newest${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Pons API ${res.status}`);
    const j = await res.json();
    if (!Array.isArray(j.items)) throw new Error("Pons API: unexpected shape");
    return j;
  }

  /** The `sample` newest launches created before now - 25 h (a crafted cursor jumps straight there). */
  async function sampleLaunches(sample, nowSec = Math.floor(Date.now() / 1000)) {
    const out = [];
    let cursor = `${nowSec - MIN_AGE}.0xffffffffffffffffffffffffffffffffffffffff`;
    while (out.length < sample && cursor) {
      const page = await ponsPage(cursor);
      for (const it of page.items) {
        const ok = /^0x[0-9a-f]{40}$/i.test(it.address) && /^0x[0-9a-f]{40}$/i.test(it.deployer || "") && Number.isInteger(it.launchedBlock);
        if (ok && it.createdAt <= nowSec - MIN_AGE) out.push(it);
      }
      cursor = page.items.length ? page.nextCursor : null;
    }
    return out.slice(0, sample);
  }

  /** eth_getLogs that splits the block range in two whenever the node refuses it. */
  async function getLogs(filter, from, to, depth = 0) {
    try {
      return await rpc.call("eth_getLogs", [{ ...filter, fromBlock: toHex(from), toBlock: toHex(to) }]);
    } catch (e) {
      if (depth > 6 || to <= from) throw e;
      const mid = from + Math.floor((to - from) / 2);
      return [...(await getLogs(filter, from, mid, depth + 1)), ...(await getLogs(filter, mid + 1, to, depth + 1))];
    }
  }

  const blockTime = async (n) => Number((await rpc.call("eth_getBlockByNumber", [toHex(n), false])).timestamp);

  /** One launch -> { hadBag, firstSellSec, firstMoveSec } (seconds after launch, null when not inside 24 h). */
  async function scanLaunch(launch, head) {
    const dev = padAddr(launch.deployer);
    const from = launch.launchedBlock;
    const to = Math.min(head, from + 24 * HOUR * BLOCKS_PER_SEC_GUESS);
    const [ins, outs] = await Promise.all([
      getLogs({ address: launch.address, topics: [TRANSFER_TOPIC, null, dev] }, from, to),
      getLogs({ address: launch.address, topics: [TRANSFER_TOPIC, dev] }, from, to),
    ]);
    const real = outs.filter((l) => BigInt(l.data) > 0n).map((l) => ({ block: Number(l.blockNumber), kind: classifyOut("0x" + l.topics[2].slice(26), launch.curve) }));
    const firstSell = real.find((o) => o.kind === "sell");
    const firstMove = real.find((o) => o.kind !== "burn");
    const since = async (o) => {
      if (!o) return null;
      const dt = (await blockTime(o.block)) - launch.createdAt;
      return dt <= 24 * HOUR ? Math.max(0, dt) : null;
    };
    const firstSellSec = await since(firstSell);
    const firstMoveSec = firstMove === firstSell ? firstSellSec : await since(firstMove);
    const hadBag = ins.some((l) => BigInt(l.data) > 0n) || real.length > 0;
    return { hadBag, firstSellSec, firstMoveSec };
  }

  async function compute({ sample = 200 } = {}) {
    const started = Date.now();
    const head = Number(await rpc.call("eth_blockNumber"));
    const launches = await sampleLaunches(sample);
    if (!launches.length) throw new Error("the Pons API returned no launches older than 25 h");
    const scanned = await pool(launches, CONCURRENCY, (l) => scanLaunch(l, head));
    const ok = scanned.filter((r) => !r.error);
    const times = launches.map((l) => l.createdAt);
    return {
      ...summarize(ok),
      errors: scanned.length - ok.length,
      window: { oldestLaunchUtc: new Date(Math.min(...times) * 1000).toISOString(), newestLaunchUtc: new Date(Math.max(...times) * 1000).toISOString() },
      method: METHOD,
      computedAt: new Date().toISOString(),
      tookMs: Date.now() - started,
      headBlock: head,
    };
  }

  return { compute, sampleLaunches, scanLaunch };
}
