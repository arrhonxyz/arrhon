// CLI smoke tests: offline (a stub HTTP server stands in for the Arrhon API; no chain, no Pons API).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { run, parseArgs, CliError, HELP } from "../lib/cli.mjs";
import { summarize, classifyOut, POOL_MANAGER } from "../lib/research.mjs";
import { createRpc } from "../lib/rpc.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "arrhon.mjs");
const capture = () => {
  const lines = [];
  return { lines, print: (l) => lines.push(String(l)) };
};

test("bin: --help and --version exit 0", () => {
  const h = spawnSync(process.execPath, [BIN, "--help"], { encoding: "utf8" });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /arrhon research/);
  const v = spawnSync(process.execPath, [BIN, "--version"], { encoding: "utf8" });
  assert.equal(v.status, 0);
  assert.match(v.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test("bin: unknown command exits 1 with a hint", () => {
  const r = spawnSync(process.execPath, [BIN, "frobnicate"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown command/);
});

test("parseArgs handles positionals, values and flags", () => {
  assert.deepEqual(parseArgs(["check", "3", "--fork", "--api", "http://x"]), { _: ["check", "3"], fork: true, api: "http://x" });
});

test("write commands refuse to run without --fork", async () => {
  for (const argv of [["check", "0"], ["slash", "0"], ["release", "0"], ["move", "0"], ["post", "--token", "0x1", "--eth", "1"]]) {
    await assert.rejects(run(argv, capture()), (e) => e instanceof CliError && /--fork/.test(e.message));
  }
});

test("help text never offers a live-chain write", () => {
  assert.match(HELP, /Nothing in this tool can send a transaction to Robinhood Chain/);
});

test("read-only rpc refuses send methods before any network call", async () => {
  const rpc = createRpc("http://127.0.0.1:1", { readOnly: true });
  await assert.rejects(rpc.call("eth_sendRawTransaction", ["0x00"]), /read-only/);
  await assert.rejects(rpc.call("eth_sendTransaction", [{}]), /read-only/);
});

test("research summary math", () => {
  const rows = [
    { hadBag: true, firstSellSec: 30, firstMoveSec: 30 },
    { hadBag: true, firstSellSec: 7200, firstMoveSec: 100 },
    { hadBag: true, firstSellSec: null, firstMoveSec: null },
    { hadBag: true, firstSellSec: 60, firstMoveSec: 60 },
    { hadBag: false, firstSellSec: null, firstMoveSec: null },
  ];
  const s = summarize(rows);
  assert.equal(s.launchesScanned, 5);
  assert.equal(s.devsWithBag, 4);
  assert.equal(s.sold1h, 2);
  assert.equal(s.pctSold1h, 50);
  assert.equal(s.sold24h, 3);
  assert.equal(s.moved1h, 3);
  assert.equal(s.medianSecondsToFirstSell, 60);
});

test("transfer classification: curve and pool are sales, dead is a burn", () => {
  const curve = "0x956CeBca738476AB6049f93A30f38A4Fc5Fc836E";
  assert.equal(classifyOut(curve.toLowerCase(), curve), "sell");
  assert.equal(classifyOut(POOL_MANAGER, null), "sell");
  assert.equal(classifyOut("0x000000000000000000000000000000000000dEaD", curve), "burn");
  assert.equal(classifyOut("0x1111111111111111111111111111111111111111", curve), "send");
});

test("bonds / check / post against a stub Arrhon API", async () => {
  const seen = [];
  const bond = { id: 0, symbol: "ZSH", ethAtStake: "0.495", pledge: "100", status: "holding", secondsLeft: 90000, dev: "0x13371e7CBF73cd2175d525dda6af1F68f9eA6649", unlockUtc: "2026-12-17T00:00:00.000Z" };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const d of req) body += d;
    seen.push({ method: req.method, url: req.url, body });
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/bonds" && req.method === "GET") return res.end(JSON.stringify({ network: "local fork demo", totals: { count: 1, holding: 1, slashed: 0, released: 0, ethHolding: "0.495" }, bonds: [bond] }));
    if (req.url === "/api/bonds/0/check") return res.end(JSON.stringify({ sent: false, reason: { name: "StillHolding", args: ["100", "100"] } }));
    if (req.url === "/api/bonds" && req.method === "POST") return res.end(JSON.stringify({ id: 1, bond: { ...bond, id: 1 }, trace: { kind: "post", tx: "0xabc", block: 1 } }));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "no such API route" }));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const api = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = capture();
    await run(["bonds", "--api", api], a);
    assert.match(a.lines[0], /1 bonds, 1 holding/);
    assert.match(a.lines[1], /#0\s+ZSH/);

    const b = capture();
    await run(["check", "0", "--fork", "--api", api], b);
    assert.match(b.lines[0], /not slashed\. StillHolding\(100, 100\)\. Nothing was sent/);

    const c = capture();
    await run(["post", "--token", "0xb2557939e768b0D7Eb14e11265448814AA954737", "--eth", "0.5", "--pledge-pct", "50", "--days", "2", "--fork", "--api", api], c);
    assert.match(c.lines[0], /bond #1 posted on the local fork/);
    const posted = JSON.parse(seen.find((s) => s.method === "POST" && s.url === "/api/bonds").body);
    assert.equal(posted.pledgePct, 50);
    assert.equal(posted.eth, "0.5");

    await assert.rejects(run(["release", "9", "--fork", "--api", api], capture()), /404/);
  } finally {
    server.close();
  }
});

test("a dead server gives a clear message", async () => {
  await assert.rejects(run(["bonds", "--api", "http://127.0.0.1:9"], capture()), /cannot reach the Arrhon server/);
});
