// Bond operations on the local fork: list, post (as the coin's real deployer, impersonated on the fork only),
// move the bag, check (slash only when an eth_call says it would succeed) and release.
import { formatEther, formatUnits, parseEther, parseUnits, parseAbi, encodeFunctionData } from "viem";
import {
  abis, actor, coinInfo, D, DEAD, decodeLogs, ERC20, CURVE, explainError, KEEPER, PONS, readCall, sendTx, serial, setBalance,
} from "./fork.mjs";
import { fork } from "./chain.mjs";
import { assertFork } from "./fork.mjs";
import { SIG_BYTES } from "./wots.mjs";

const STATUS = ["none", "holding", "slashed", "released"];
const ROUTES = ["none", "Pons curve", "Uniswap v4 pool"];
const SLIPPAGE_BPS = 300n; // min-out = 97% of the simulated slash
const FACTORY = parseAbi([
  "function getLaunchedToken(address) view returns ((address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, uint256 sweptAt, bool exists))",
]);

export class UserError extends Error {
  constructor(message, status = 400, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const isB32 = (h) => typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h);
const isAddr = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const nowOnFork = async () => Number((await fork.call("eth_getBlockByNumber", ["latest", false])).timestamp);
const coins = new Map(); // token -> coin info (symbol, decimals, dev), refreshed on demand
const traces = new Map(); // bond id -> last trace (slash/move/release), in memory

async function coin(token) {
  const key = token.toLowerCase();
  if (!coins.has(key)) {
    const c = await coinInfo(token);
    if (!c) throw new UserError("not a Pons coin: neither Pons factory knows this address");
    coins.set(key, c);
  }
  return coins.get(key);
}

function shapeBond(id, b, chk, c, now, pq) {
  return {
    id,
    dev: b.dev,
    token: b.token,
    symbol: c?.symbol ?? "?",
    decimals: c?.decimals ?? 18,
    pledge: formatUnits(b.pledge, c?.decimals ?? 18),
    devBalance: formatUnits(chk[1], c?.decimals ?? 18),
    ethAtStake: formatEther(b.amount),
    unlockAt: Number(b.unlockAt),
    unlockUtc: new Date(Number(b.unlockAt) * 1000).toISOString(),
    secondsLeft: Math.max(0, Number(b.unlockAt) - now),
    status: STATUS[Number(b.status)],
    slashable: chk[0],
    lastTrace: traces.get(id) || null,
    pq: pq && !/^0x0{64}$/.test(pq.key) ? { key: pq.key, nonce: Number(pq.nonce) } : null,
    network: "local fork demo",
  };
}

export async function getBond(id) {
  const A = abis();
  const count = Number(await readCall(D().bond, A.bond.abi, "bondCount"));
  if (!Number.isInteger(id) || id < 0 || id >= count) throw new UserError("no bond with that id", 404);
  const [b, chk, now, key, nonce] = await Promise.all([
    readCall(D().bond, A.bond.abi, "getBond", [BigInt(id)]),
    readCall(D().bond, A.bond.abi, "check", [BigInt(id)]),
    nowOnFork(),
    readCall(D().bond, A.bond.abi, "pqKeyOf", [BigInt(id)]),
    readCall(D().bond, A.bond.abi, "pqNonceOf", [BigInt(id)]),
  ]);
  const c = await coin(b.token).catch(() => null);
  return shapeBond(id, b, chk, c, now, { key, nonce });
}

export async function listBonds() {
  const A = abis();
  const count = Number(await readCall(D().bond, A.bond.abi, "bondCount"));
  const ids = Array.from({ length: count }, (_, i) => count - 1 - i).slice(0, 200); // newest first, capped
  const bonds = [];
  for (const id of ids) bonds.push(await getBond(id));
  const reserveWei = BigInt(await fork.call("eth_getBalance", [D().reserve, "latest"]));
  const totals = {
    count,
    holding: bonds.filter((b) => b.status === "holding").length,
    slashed: bonds.filter((b) => b.status === "slashed").length,
    released: bonds.filter((b) => b.status === "released").length,
    ethHolding: formatEther(bonds.filter((b) => b.status === "holding").reduce((s, b) => s + parseEther(b.ethAtStake), 0n)),
    reserveEth: formatEther(reserveWei),
  };
  return { network: "local fork demo of Robinhood Chain (chain 4663)", contracts: D(), totals, bonds };
}

/** Validates a post request. Amounts are decimal strings: pledge in whole tokens (or pledgePct of the dev bag), eth in ETH. */
export function validatePost(input) {
  const { token, eth, unlockAt } = input || {};
  if (!isAddr(token)) throw new UserError("token: a 0x contract address (40 hex characters)");
  if (typeof eth !== "string" || !/^\d{1,4}(\.\d{1,18})?$/.test(eth)) throw new UserError("eth: a decimal amount of ETH, e.g. 0.5");
  const wei = parseEther(eth);
  if (wei < parseEther("0.001") || wei > parseEther("100")) throw new UserError("eth: between 0.001 and 100 ETH on the demo fork");
  if (!Number.isInteger(unlockAt) || unlockAt < 0 || unlockAt > 2 ** 40) throw new UserError("unlockAt: a unix time in seconds");
  const hasPct = input.pledgePct !== undefined;
  if (hasPct && !(Number.isInteger(input.pledgePct) && input.pledgePct >= 1 && input.pledgePct <= 100)) throw new UserError("pledgePct: 1 to 100");
  if (!hasPct && (typeof input.pledge !== "string" || !/^\d{1,30}(\.\d{1,18})?$/.test(input.pledge))) throw new UserError("pledge: a decimal token amount");
  const pqKey = input.pqKey === undefined || input.pqKey === null ? null : input.pqKey;
  if (pqKey !== null && !(isB32(pqKey) && !/^0x0{64}$/.test(pqKey))) throw new UserError("pqKey: a non-zero 32-byte hex key hash (0x + 64 hex)");
  return { token, wei, unlockAt, pledgePct: hasPct ? input.pledgePct : null, pledge: hasPct ? null : input.pledge, pqKey };
}

export function postBond(input) {
  const v = validatePost(input);
  return serial(async () => {
    const A = abis();
    const c = await coin(v.token);
    if (c.route === 0) throw new UserError("this coin cannot be bought with ETH by the burner (no ETH route)");
    const balance = await readCall(v.token, ERC20, "balanceOf", [c.dev]);
    const pledge = v.pledgePct ? (balance * BigInt(v.pledgePct)) / 100n : parseUnits(v.pledge, c.decimals);
    // the impersonated dev gets the ETH on the fork only (setBalance is an anvil cheat, refused anywhere else)
    const ethNow = BigInt(await fork.call("eth_getBalance", [c.dev, "latest"]));
    await setBalance(c.dev, ethNow + v.wei + parseEther("0.05"));
    const data = v.pqKey
      ? encodeFunctionData({ abi: A.bond.abi, functionName: "postPQ", args: [v.token, pledge, BigInt(v.unlockAt), v.pqKey] })
      : encodeFunctionData({ abi: A.bond.abi, functionName: "post", args: [v.token, pledge, BigInt(v.unlockAt)] });
    try {
      const r = await sendTx({ from: c.dev, to: D().bond, data, value: v.wei });
      const events = decodeLogs(r);
      const posted = events.find((e) => e.event === "Posted");
      const id = Number(posted.args.id);
      const trace = { kind: v.pqKey ? "postPQ" : "post", tx: r.transactionHash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), events, devBalance: formatUnits(balance, c.decimals) };
      traces.set(id, trace);
      return { id, bond: await getBond(id), trace, impersonated: c.dev, note: "local fork demo: the coin's real deployer is impersonated on the fork; nothing is sent to Robinhood Chain" };
    } catch (e) {
      throw new UserError("the contract refused the bond", 422, explainError(e));
    }
  });
}

async function curveOf(token) {
  for (const f of [PONS.curveFactory]) {
    const l = await readCall(f, FACTORY, "getLaunchedToken", [token]);
    if (l.exists) return l.curve;
  }
  return null;
}

/** The dev moves part of the bag: sells on the Pons curve while the coin is on it, else sends it to a fresh wallet. */
export function moveBag(id, pct = 25) {
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw new UserError("pct: 1 to 100");
  return serial(async () => {
    const b = await getBond(id);
    if (b.status !== "holding") throw new UserError(`bond ${id} is ${b.status}`, 409);
    const c = await coin(b.token);
    const before = await readCall(b.token, ERC20, "balanceOf", [b.dev]);
    const amount = (before * BigInt(pct)) / 100n;
    if (amount === 0n) throw new UserError("the dev wallet holds no tokens to move", 409);
    const txs = [];
    let how;
    if (c.route === 1) {
      const curve = await curveOf(b.token);
      txs.push(await sendTx({ from: b.dev, to: b.token, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [curve, amount] }) }));
      txs.push(await sendTx({ from: b.dev, to: curve, data: encodeFunctionData({ abi: CURVE, functionName: "sell", args: [amount, 0n, b.dev] }) }));
      how = "sold on the Pons curve";
    } else {
      txs.push(await sendTx({ from: b.dev, to: b.token, data: encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [actor("elsewhere." + id), amount] }) }));
      how = "sent to a fresh wallet";
    }
    const after = await readCall(b.token, ERC20, "balanceOf", [b.dev]);
    const trace = {
      kind: "move", how, pct, txs: txs.map((r) => r.transactionHash), block: Number(txs.at(-1).blockNumber),
      devBalanceBefore: formatUnits(before, c.decimals), devBalanceAfter: formatUnits(after, c.decimals), pledge: b.pledge,
    };
    traces.set(id, trace);
    return { bond: await getBond(id), trace };
  });
}

/** Anyone: run slash as an eth_call first; send it on the fork only when it would succeed. */
export function checkBond(id) {
  return serial(async () => {
    const A = abis();
    const b = await getBond(id);
    if (b.status !== "holding") return { wouldSlash: false, sent: false, reason: { name: "NotHolding", args: [b.status] }, bond: b };
    const sim = encodeFunctionData({ abi: A.bond.abi, functionName: "slash", args: [BigInt(id), 0n] });
    let quote;
    try {
      const ret = await fork.call("eth_call", [{ from: KEEPER, to: D().bond, data: sim }, "latest"]);
      quote = BigInt(ret);
    } catch (e) {
      return { wouldSlash: false, sent: false, reason: explainError(e), bond: b };
    }
    const minBurned = (quote * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    const deadBefore = await readCall(b.token, ERC20, "balanceOf", [DEAD]);
    const data = encodeFunctionData({ abi: A.bond.abi, functionName: "slash", args: [BigInt(id), minBurned] });
    let r;
    try {
      r = await sendTx({ from: KEEPER, to: D().bond, data });
    } catch (e) {
      throw new UserError("slash reverted on the fork", 422, explainError(e));
    }
    const deadAfter = await readCall(b.token, ERC20, "balanceOf", [DEAD]);
    const events = decodeLogs(r);
    const slashed = events.find((e) => e.event === "Slashed");
    const burned = events.find((e) => e.event === "Burned");
    const dec = b.decimals;
    const trace = {
      kind: "slash", tx: r.transactionHash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), caller: KEEPER,
      balanceCheck: { devBalance: formatUnits(BigInt(slashed.args.devBalance), dec), pledge: formatUnits(BigInt(slashed.args.pledge), dec), below: true },
      buy: { ethSpent: formatEther(BigInt(slashed.args.ethSpent)), route: ROUTES[Number(burned?.args.route ?? 0)], quotedTokens: formatUnits(quote, dec), minBurned: formatUnits(minBurned, dec) },
      burn: { tokensBurned: formatUnits(BigInt(slashed.args.tokensBurned), dec), deadBefore: formatUnits(deadBefore, dec), deadAfter: formatUnits(deadAfter, dec), dead: DEAD },
      transfersToDead: events.filter((e) => e.event === "Transfer" && String(e.args.to).toLowerCase() === DEAD).length,
    };
    traces.set(id, trace);
    return { wouldSlash: true, sent: true, trace, bond: await getBond(id) };
  });
}

/** The dev takes the bond back after the unlock date (simulated first, sent only when it would succeed). */
export function releaseBond(id) {
  return serial(async () => {
    const A = abis();
    const b = await getBond(id);
    const data = encodeFunctionData({ abi: A.bond.abi, functionName: "release", args: [BigInt(id)] });
    try {
      await fork.call("eth_call", [{ from: b.dev, to: D().bond, data }, "latest"]);
    } catch (e) {
      return { released: false, reason: explainError(e), bond: b };
    }
    const r = await sendTx({ from: b.dev, to: D().bond, data });
    const trace = { kind: "release", tx: r.transactionHash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), events: decodeLogs(r) };
    traces.set(id, trace);
    return { released: true, trace, bond: await getBond(id) };
  });
}

export const coinForDemo = coin;

// ------------------------------------------------------------------ post-quantum release key (WOTS+)

/**
 * Demo setup for the home page: post a small PQ bond on a recent real Pons coin (its deployer impersonated on the fork)
 * with the key hash the browser generated, then move the FORK clock past the 1 hour minimum lock so it can be released.
 * Returns what the browser needs to sign: chain id, bond contract, bond id, key nonce, and the contract's own digest.
 */
export async function pqDemoPost(input, demoCoins) {
  const { pqKey, recipient } = input || {};
  if (!isB32(pqKey) || /^0x0{64}$/.test(pqKey)) throw new UserError("pqKey: a non-zero 32-byte hex key hash");
  if (!isAddr(recipient) || /^0x0{40}$/.test(recipient)) throw new UserError("recipient: a non-zero 0x address");
  const coins = await demoCoins();
  if (!coins.length) throw new UserError("no recent Pons coin with a dev bag is readable on the fork right now", 503);
  // the fork's block clock is not the wall clock (it starts from the forked block's time): take the later of the two,
  // add the 1 hour minimum lock and a margin, then set the next block's time just past the unlock date
  const now = Math.max(await nowOnFork(), Math.floor(Date.now() / 1000));
  const unlockAt = now + 3600 + 300;
  const r = await postBond({ token: coins[0].token, eth: "0.01", pledgePct: 50, unlockAt, pqKey });
  const before = await nowOnFork();
  const warp = await serial(async () => {
    await assertFork();
    await fork.call("evm_setNextBlockTimestamp", ["0x" + (unlockAt + 1).toString(16)]);
    await fork.call("evm_mine", []);
    return nowOnFork();
  });
  const A = abis();
  const digest = await readCall(D().bond, A.bond.abi, "pqReleaseDigest", [BigInt(r.id), recipient]);
  return {
    id: r.id, chainId: Number(await fork.call("eth_chainId")), bondContract: D().bond, nonce: 0, recipient, digest,
    bond: await getBond(r.id), postTx: r.trace.tx, postGas: r.trace.gasUsed, impersonated: r.impersonated,
    forkClock: { unlockAt, now: warp, movedSeconds: warp - before },
    note: "local fork demo: the coin's real deployer posted this bond on the fork (impersonated), and the fork clock was moved just past the unlock date (the minimum lock is 1 hour). Nothing is sent to Robinhood Chain.",
  };
}

/** releasePQ on the fork: simulated first; sent by the KEEPER wallet (an ECDSA wallet that only pays gas). */
export function pqRelease(id, input) {
  const { recipient, pubSeed, sig } = input || {};
  if (!isAddr(recipient)) throw new UserError("recipient: a 0x address");
  if (!isB32(pubSeed)) throw new UserError("pubSeed: 32-byte hex");
  if (!Array.isArray(sig) || sig.length !== 67 || !sig.every(isB32)) throw new UserError("sig: 67 values of 32-byte hex (2,144 bytes)");
  return serial(async () => {
    const A = abis();
    const b = await getBond(id);
    const data = encodeFunctionData({ abi: A.bond.abi, functionName: "releasePQ", args: [BigInt(id), recipient, pubSeed, sig] });
    try {
      await fork.call("eth_call", [{ from: KEEPER, to: D().bond, data }, "latest"]);
    } catch (e) {
      return { released: false, sent: false, reason: explainError(e), bond: b };
    }
    const before = BigInt(await fork.call("eth_getBalance", [recipient, "latest"]));
    const r = await sendTx({ from: KEEPER, to: D().bond, data });
    const after = BigInt(await fork.call("eth_getBalance", [recipient, "latest"]));
    const trace = {
      kind: "releasePQ", tx: r.transactionHash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), submitter: KEEPER,
      calldataBytes: (data.length - 2) / 2, signatureBytes: SIG_BYTES, recipient,
      recipientBefore: formatEther(before), recipientAfter: formatEther(after), recipientGot: formatEther(after - before), events: decodeLogs(r),
    };
    traces.set(id, trace);
    return { released: true, sent: true, trace, bond: await getBond(id) };
  });
}
