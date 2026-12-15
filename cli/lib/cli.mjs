// arrhon CLI commands. Read-only against Robinhood Chain (research) and against an Arrhon server (bonds); every
// write goes to the server's LOCAL FORK API and needs an explicit --fork flag. There is no live-chain write path.
import { createRequire } from "node:module";
import { createResearch, DEFAULT_RPC, DEFAULT_PONS_API } from "./research.mjs";

const VERSION = createRequire(import.meta.url)("../package.json").version;
const DEFAULT_API = "http://127.0.0.1:5500";

export const HELP = `arrhon ${VERSION}: dev bonds for Robinhood Chain coins

Usage
  arrhon research [--sample 200] [--json] [--rpc URL]   live Pons dev-sell stats (read-only)
  arrhon bonds [--api URL] [--json]                     list bonds on an Arrhon server's fork
  arrhon check <id> --fork [--api URL]                  run slash as a call; send it on the fork only if it would succeed
  arrhon post --token 0x.. --eth 0.5 (--pledge N | --pledge-pct P) --days D --fork [--api URL]
                                                        post a bond as the coin's deployer (impersonated on the fork)
  arrhon move <id> [--pct 25] --fork [--api URL]        the dev moves part of the bag (fork demo)
  arrhon slash <id> --fork [--api URL]                  same as check: it never slashes a bond that holds
  arrhon release <id> --fork [--api URL]                the dev takes the bond back after the unlock date
  arrhon --help | --version

Write commands are POSTs to an Arrhon server's fork API (default ${DEFAULT_API}, or ARRHON_API / --api);
that server sends them on its local anvil fork. This tool holds no keys and cannot sign, so nothing in it can send a
transaction to Robinhood Chain. Only point --api at a server you run or trust.`;

/** Tiny argv parser: positionals + --key value + --flag. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    } else if (a === "-h") out.help = true;
    else if (a === "-v") out.version = true;
    else out._.push(a);
  }
  return out;
}

export class CliError extends Error {}

const fmtDur = (s) => (s === null || s === undefined ? "n/a" : s < 120 ? `${Math.round(s)} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const fmtLeft = (s) => (s <= 0 ? "unlocked" : s < 3600 ? `${Math.ceil(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`);
const short = (a) => `${a.slice(0, 6)}..${a.slice(-4)}`;

function bondId(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new CliError("give a bond id, e.g. arrhon check 0 --fork");
  return n;
}

function needFork(args) {
  if (args.fork !== true) throw new CliError("this command writes, and writes only go to the local fork: add --fork");
}

async function api(base, path, body) {
  const url = new URL(path, base).toString();
  let res;
  try {
    res = await fetch(url, body === undefined ? { signal: AbortSignal.timeout(60_000) } : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
    });
  } catch (e) {
    throw new CliError(`cannot reach the Arrhon server at ${base} (${e.cause?.code || e.message}). Start it with npm start, or pass --api URL`);
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new CliError(`${res.status} ${j.error || res.statusText}${j.detail ? `: ${j.detail.name}(${(j.detail.args || []).join(", ")})` : ""}`);
  return j;
}

function printTrace(t, print) {
  if (!t) return;
  if (t.kind === "slash") {
    print(`  balance check  dev holds ${t.balanceCheck.devBalance}, pledged ${t.balanceCheck.pledge}: below, slashable`);
    print(`  buy            ${t.buy.ethSpent} ETH on the ${t.buy.route} (min-out ${t.buy.minBurned})`);
    print(`  burn           ${t.burn.tokensBurned} tokens to ${t.burn.dead} (dead balance ${t.burn.deadBefore} -> ${t.burn.deadAfter})`);
    print(`  tx             ${t.tx} block ${t.block}, gas ${t.gasUsed} (local fork)`);
  } else if (t.kind === "move") {
    print(`  moved          ${t.pct}% ${t.how}: ${t.devBalanceBefore} -> ${t.devBalanceAfter} (pledge ${t.pledge})`);
  } else if (t.tx) print(`  tx             ${t.tx} block ${t.block} (local fork)`);
}

export async function run(argv, { print = console.log, env = process.env } = {}) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const base = typeof args.api === "string" ? args.api : env.ARRHON_API || DEFAULT_API;
  if (args.version) return print(VERSION);
  if (args.help || !cmd || cmd === "help") return print(HELP);

  if (cmd === "research") {
    const sample = args.sample === undefined ? 200 : Number(args.sample);
    if (!Number.isInteger(sample) || sample < 10 || sample > 1000) throw new CliError("--sample: 10 to 1000");
    const r = await createResearch({ rpcUrl: typeof args.rpc === "string" ? args.rpc : DEFAULT_RPC, ponsApi: env.PONS_API || DEFAULT_PONS_API }).compute({ sample });
    if (args.json) return print(JSON.stringify(r, null, 2));
    print(`Pons dev wallets, ${r.launchesScanned} launches (${r.window.oldestLaunchUtc} to ${r.window.newestLaunchUtc} UTC)`);
    print(`  held a bag        ${r.devsWithBag}`);
    print(`  sold within 1 h   ${r.pctSold1h}% (${r.sold1h})`);
    print(`  sold within 24 h  ${r.pctSold24h}% (${r.sold24h})`);
    print(`  moved within 1 h  ${r.pctMoved1h}% (sold or sent elsewhere)`);
    print(`  median first sale ${fmtDur(r.medianSecondsToFirstSell)} after launch`);
    print(`  computed ${r.computedAt} UTC, ${r.errors} errors. Read-only: Pons API + Robinhood Chain RPC.`);
    return;
  }

  if (cmd === "bonds") {
    const j = await api(base, "/api/bonds");
    if (args.json) return print(JSON.stringify(j, null, 2));
    print(`${j.network}: ${j.totals.count} bonds, ${j.totals.holding} holding, ${j.totals.slashed} slashed, ${j.totals.released} released, ${j.totals.ethHolding} ETH at stake`);
    for (const b of j.bonds) {
      print(`  #${String(b.id).padEnd(4)} ${b.symbol.padEnd(10).slice(0, 10)} ${b.ethAtStake.padStart(8)} ETH  pledge ${Number(b.pledge).toExponential(2)}  ${b.status.padEnd(8)} ${b.status === "holding" ? fmtLeft(b.secondsLeft) : ""}  dev ${short(b.dev)}`);
    }
    return;
  }

  if (cmd === "check" || cmd === "slash") {
    needFork(args);
    const id = bondId(args._[1]);
    const j = await api(base, `/api/bonds/${id}/check`, {});
    if (args.json) return print(JSON.stringify(j, null, 2));
    if (!j.sent) return print(`bond #${id}: not slashed. ${j.reason.name}(${(j.reason.args || []).join(", ")}). Nothing was sent.`);
    print(`bond #${id}: SLASHED on the local fork`);
    return printTrace(j.trace, print);
  }

  if (cmd === "post") {
    needFork(args);
    const days = Number(args.days ?? 7);
    if (!(days >= 0.05 && days <= 365)) throw new CliError("--days: 0.05 to 365");
    if (typeof args.token !== "string" || typeof args.eth !== "string") throw new CliError("post needs --token 0x.. and --eth AMOUNT");
    const body = { token: args.token, eth: args.eth, unlockAt: Math.floor(Date.now() / 1000 + days * 86400) };
    if (args["pledge-pct"] !== undefined) body.pledgePct = Number(args["pledge-pct"]);
    else if (typeof args.pledge === "string") body.pledge = args.pledge;
    else body.pledgePct = 100;
    const j = await api(base, "/api/bonds", body);
    if (args.json) return print(JSON.stringify(j, null, 2));
    print(`bond #${j.id} posted on the local fork: ${j.bond.ethAtStake} ETH against ${j.bond.pledge} ${j.bond.symbol}, unlocks ${j.bond.unlockUtc}`);
    return printTrace(j.trace, print);
  }

  if (cmd === "move") {
    needFork(args);
    const id = bondId(args._[1]);
    const j = await api(base, `/api/bonds/${id}/move`, { pct: args.pct === undefined ? 25 : Number(args.pct) });
    if (args.json) return print(JSON.stringify(j, null, 2));
    print(`bond #${id}: the dev moved part of the bag on the local fork`);
    return printTrace(j.trace, print);
  }

  if (cmd === "release") {
    needFork(args);
    const id = bondId(args._[1]);
    const j = await api(base, `/api/bonds/${id}/release`, {});
    if (args.json) return print(JSON.stringify(j, null, 2));
    if (!j.released) return print(`bond #${id}: not released. ${j.reason.name}(${(j.reason.args || []).join(", ")}). Nothing was sent.`);
    print(`bond #${id}: released to the dev on the local fork`);
    return printTrace(j.trace, print);
  }

  throw new CliError(`unknown command "${cmd}". Try arrhon --help`);
}
