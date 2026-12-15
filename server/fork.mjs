// The local anvil fork of Robinhood Chain (127.0.0.1:5501, forked through the read-only proxy on :5502).
// Boot: spawn anvil, deploy PonsBurner + Reserve + ArrhonBond from contracts/out, seed demo bonds posted by the real
// deployers of recent real Pons coins (impersonated: fork only). Every write in this file goes to the fork, and
// sendTx() refuses to run unless the node answers as anvil on chain 4663.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  encodeFunctionData, decodeFunctionResult, decodeErrorResult, decodeEventLog, encodeDeployData, parseAbi, keccak256, toHex as vToHex,
} from "viem";
import { CONFIG, ROOT } from "./env.mjs";
import { fork, live } from "./chain.mjs";

export const DEAD = "0x000000000000000000000000000000000000dead";
export const PONS = {
  curveFactory: "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e",
  poolFactory: "0x134216dE473810945cD63d6c874e7a5c42E64ced",
  universalRouter: "0x8876789976dEcBfCbBbe364623C63652db8C0904",
};
export const DEPLOY_FILE = path.join(CONFIG.dataDir, "fork.json");

const art = (file, name) => JSON.parse(fs.readFileSync(path.join(CONFIG.artifacts, `${file}.sol`, `${name}.json`), "utf8"));
export const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)", "function name() view returns (string)",
  "function decimals() view returns (uint8)", "function approve(address,uint256) returns (bool)", "function transfer(address,uint256) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
export const CURVE = parseAbi([
  "function sell(uint256 tokensIn, uint256 minQuoteOut, address recipient) returns (uint256)", "function graduated() view returns (bool)",
]);

let ABI = null;
export function abis() {
  if (ABI) return ABI;
  const outFile = path.join(CONFIG.artifacts, "ArrhonBond.sol", "ArrhonBond.json");
  if (!fs.existsSync(outFile)) buildContracts();
  ABI = { bond: art("ArrhonBond", "ArrhonBond"), reserve: art("Reserve", "Reserve"), burner: art("PonsBurner", "PonsBurner") };
  ABI.errors = [...ABI.bond.abi, ...ABI.reserve.abi, ...ABI.burner.abi].filter((x) => x.type === "error");
  return ABI;
}

function buildContracts() {
  const forge = process.env.FORGE || path.join(os.homedir(), ".foundry", "bin", process.platform === "win32" ? "forge.exe" : "forge");
  const r = spawnSync(fs.existsSync(forge) ? forge : "forge", ["build"], { cwd: path.join(ROOT, "contracts"), stdio: "inherit" });
  if (r.status !== 0) throw new Error("forge build failed: install Foundry (https://getfoundry.sh) and run `forge build` in contracts/");
}

// Fork-only actors: deterministic addresses with no mainnet history.
export const actor = (label) => "0x" + keccak256(vToHex("arrhon.fork." + label)).slice(-40);
export const DEPLOYER = actor("deployer");
export const KEEPER = actor("keeper");

// ------------------------------------------------------------------ anvil
let anvilProc = null;
export const forkState = { status: "stopped", error: null, startedAt: null, forkBlock: null, deployment: null, seeded: [] };

export async function startAnvil() {
  const bin = process.env.ANVIL || path.join(os.homedir(), ".foundry", "bin", process.platform === "win32" ? "anvil.exe" : "anvil");
  forkState.status = "starting";
  anvilProc = spawn(fs.existsSync(bin) ? bin : "anvil", [
    "--fork-url", CONFIG.proxyUrl, "--port", String(CONFIG.anvilPort), "--host", "127.0.0.1", "--chain-id", String(CONFIG.chainId),
    "--auto-impersonate", "--silent", "--allow-origin", `http://127.0.0.1:${CONFIG.sitePort}`, "--timeout", "60000", "--no-rate-limit",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let spawnError = null;
  anvilProc.on("error", (e) => { spawnError = e; forkState.status = "error"; forkState.error = `anvil could not start: ${e.message}. Install Foundry: https://getfoundry.sh`; });
  anvilProc.stderr.on("data", (d) => { forkState.error = String(d).slice(0, 400); });
  anvilProc.on("exit", (code) => { if (forkState.status !== "stopped") { forkState.status = "down"; forkState.error = `anvil exited (${code})`; } });
  for (let i = 0; i < 240; i++) {
    if (spawnError) throw new Error(forkState.error);
    if (anvilProc.exitCode !== null) throw new Error(`anvil exited (${anvilProc.exitCode}): ${forkState.error || "no output"}`);
    try {
      await fork.call("eth_chainId");
      forkState.forkBlock = Number(await fork.call("eth_blockNumber"));
      forkState.startedAt = new Date().toISOString();
      return;
    } catch {
      await new Promise((t) => setTimeout(t, 500));
    }
  }
  throw new Error("anvil did not start on :" + CONFIG.anvilPort);
}

export function stopAnvil() {
  forkState.status = "stopped";
  anvilProc?.kill();
}

/** Throws unless the fork RPC is a local anvil on chain 4663: the guard in front of every send. */
let verifiedAnvil = false;
export async function assertFork() {
  if (verifiedAnvil) return;
  const [client, chain] = await Promise.all([fork.call("web3_clientVersion"), fork.call("eth_chainId")]);
  if (!/anvil/i.test(String(client)) || Number(chain) !== CONFIG.chainId) throw new Error("refusing to send: the fork RPC is not a local anvil on chain 4663");
  verifiedAnvil = true;
}

// ------------------------------------------------------------------ calls and sends
export const readCall = async (to, abi, functionName, args = [], from) => {
  const data = encodeFunctionData({ abi, functionName, args });
  const ret = await fork.call("eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]);
  return decodeFunctionResult({ abi, functionName, data: ret });
};

/** The public RPC no longer serves the fork block's state (not an archive node). serve.mjs re-forks on this. */
export const STALE_FORK = /historical state|missing trie node|state (is )?not available|header not found/i;

export function explainError(e) {
  // a stale fork is not a contract revert: let it reach serve.mjs, which re-forks instead of reporting "Reverted(...)"
  if (STALE_FORK.test(String(e?.message || "")) || STALE_FORK.test(String(e?.data?.message || ""))) throw e;
  const data = e?.data?.data || e?.data;
  if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
    try {
      const d = decodeErrorResult({ abi: abis().errors, data });
      return { name: d.errorName, args: (d.args || []).map(String) };
    } catch {
      /* not one of ours */
    }
  }
  return { name: "Reverted", args: [String(e?.message || e).slice(0, 200)] };
}

// one write at a time, so traces and nonces stay clean
let queue = Promise.resolve();
export function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function setBalance(addr, wei) {
  await assertFork();
  await fork.call("anvil_setBalance", [addr, "0x" + BigInt(wei).toString(16)]);
}

export async function sendTx({ from, to, data, value = 0n }) {
  await assertFork();
  const tx = { from, data, value: "0x" + BigInt(value).toString(16), ...(to ? { to } : {}) };
  // simulate first so a revert comes back decoded and nothing is mined
  if (to) await fork.call("eth_call", [tx, "latest"]);
  const gas = await fork.call("eth_estimateGas", [tx]);
  const hash = await fork.call("eth_sendTransaction", [{ ...tx, gas: "0x" + ((BigInt(gas) * 13n) / 10n).toString(16) }]);
  for (let i = 0; i < 600; i++) {
    const r = await fork.call("eth_getTransactionReceipt", [hash]);
    if (r) {
      if (r.status !== "0x1") throw new Error("transaction reverted on the fork: " + hash);
      return r;
    }
    await new Promise((t) => setTimeout(t, 50));
  }
  throw new Error("no receipt for " + hash);
}

export function decodeLogs(receipt) {
  const out = [];
  const sets = [abis().bond.abi, abis().burner.abi, abis().reserve.abi, ERC20];
  for (const log of receipt.logs) {
    for (const abi of sets) {
      try {
        const ev = decodeEventLog({ abi, data: log.data, topics: log.topics });
        out.push({ address: log.address, event: ev.eventName, args: Object.fromEntries(Object.entries(ev.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])) });
        break;
      } catch {
        /* try the next abi */
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ deploy
export async function deploy() {
  const A = abis();
  await setBalance(DEPLOYER, 10n ** 20n);
  await setBalance(KEEPER, 10n ** 19n);
  const create = async (artifact, args) => {
    const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
    const r = await sendTx({ from: DEPLOYER, data });
    return r.contractAddress;
  };
  const burner = await create(A.burner, [PONS.curveFactory, PONS.poolFactory, PONS.universalRouter]);
  const reserve = await create(A.reserve, [burner]);
  const bond = await create(A.bond, [burner, reserve]);
  const d = { chainId: CONFIG.chainId, burner, reserve, bond, deployer: DEPLOYER, forkBlock: forkState.forkBlock, deployedAt: new Date().toISOString() };
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(d, null, 2));
  forkState.deployment = d;
  return d;
}

export const D = () => {
  if (!forkState.deployment) throw Object.assign(new Error("the fork is not ready yet"), { status: 503 });
  return forkState.deployment;
};

// ------------------------------------------------------------------ coins
/** Live Pons record for a token (factory, deployer, curve, stage), read on the fork (which mirrors mainnet). */
export async function coinInfo(token) {
  const A = abis();
  const dev = await readCall(D().burner, A.burner.abi, "devOf", [token]);
  if (/^0x0{40}$/i.test(dev)) return null;
  const [route, symbol, name, devBalance, decimals] = await Promise.all([
    readCall(D().burner, A.burner.abi, "route", [token]),
    readCall(token, ERC20, "symbol").catch(() => "?"),
    readCall(token, ERC20, "name").catch(() => "?"),
    readCall(token, ERC20, "balanceOf", [dev]),
    readCall(token, ERC20, "decimals").catch(() => 18),
  ]);
  return { token, dev, route: Number(route), symbol, name, devBalance, decimals: Number(decimals) };
}

/** Recent real Pons coins whose deployer still holds a bag, newest first (curve-stage coins first: the demo sells there). */
export async function pickDemoCoins(n = 3) {
  const items = [];
  let cursor = "";
  for (let page = 0; page < 6; page++) {
    const res = await fetch(`${CONFIG.ponsApi}/launches?sort=newest${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { signal: AbortSignal.timeout(30_000) });
    const j = await res.json();
    items.push(...(j.items || []).filter((i) => /^0x[0-9a-f]{40}$/i.test(i.address) && /^0x[0-9a-f]{40}$/i.test(i.deployer || "") && i.quote?.isNative));
    if (!j.nextCursor) break;
    cursor = j.nextCursor;
  }
  // pre-filter on the fork itself (parallel reads): coins launched after the fork block do not exist there, and the
  // deployer must still hold a bag at the fork block. A long-running fork otherwise filters every recent coin out.
  const holding = [];
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10);
    const bals = await Promise.all(batch.map((it) => readCall(it.address, ERC20, "balanceOf", [it.deployer]).then(BigInt).catch(() => 0n)));
    batch.forEach((it, k) => bals[k] > 10n ** 18n && holding.push(it));
  }
  const sorted = [...holding.filter((i) => i.stage === "curve"), ...holding.filter((i) => i.stage !== "curve")];
  const picked = [];
  for (const it of sorted) {
    if (picked.length >= n) break;
    if (picked.some((p) => p.dev.toLowerCase() === it.deployer.toLowerCase())) continue;
    try {
      const c = await coinInfo(it.address);
      if (c && c.route > 0 && c.devBalance > 10n ** 18n) picked.push({ ...c, createdAt: it.createdAt, stage: it.stage });
    } catch {
      /* skip coins that fail to read on the fork */
    }
  }
  return picked;
}
