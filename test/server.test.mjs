// Server unit tests (offline): read-only proxy filter, admin login/session/config, bond input validation, limiter.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filterRpcBody, READ_METHODS } from "../server/proxy.mjs";
import { createAdmin, validateConfig, DEFAULT_CONFIG } from "../server/admin.mjs";
import { validatePost, UserError } from "../server/bonds.mjs";
import { createLimiter } from "../server/limit.mjs";

test("proxy: read methods pass, every send/sign method is refused", () => {
  const { allowed, refused } = filterRpcBody([
    { id: 1, method: "eth_call" },
    { id: 2, method: "eth_sendRawTransaction" },
    { id: 3, method: "eth_sendTransaction" },
    { id: 4, method: "anvil_setBalance" },
    { id: 5, method: "eth_getLogs" },
    { id: 6, method: "personal_sign" },
  ]);
  assert.deepEqual(allowed.map((a) => a.id), [1, 5]);
  assert.deepEqual(refused.map((r) => r.id), [2, 3, 4, 6]);
  for (const m of READ_METHODS) assert.doesNotMatch(m, /send|sign|anvil|hardhat|evm_/);
});

test("proxy: a single refused call returns a JSON-RPC error", () => {
  const r = filterRpcBody({ id: 9, method: "eth_sendRawTransaction" });
  assert.equal(r.batch, false);
  assert.equal(r.allowed.length, 0);
  assert.equal(r.refused[0].error.code, -32601);
});

function hashOf(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex")}`;
}

test("admin: login once, session cookie gates config edits, rate limit on wrong passwords", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arrhon-admin-"));
  const admin = createAdmin({ dataDir: dir, env: { ADMIN_HASH: hashOf("correct horse battery"), SESSION_SECRET: crypto.randomBytes(32).toString("hex") } });
  assert.equal(admin.update("", { ca: "" }).status, 401);
  assert.equal((await admin.login("1.1.1.1", "nope")).status, 401);
  const ok = await admin.login("1.1.1.1", "correct horse battery");
  assert.equal(ok.status, 200);
  const cookie = ok.setCookie.split(";")[0];
  assert.match(ok.setCookie, /HttpOnly; Secure; SameSite=Strict/);
  assert.equal(admin.update(cookie, { launched: true }).status, 400, "launched needs a CA");
  const r = admin.update(cookie, { ca: "0x" + "ab".repeat(20), launched: true, buyUrl: "https://pons.family/x" });
  assert.equal(r.status, 200);
  assert.equal(admin.read().launched, true);
  assert.equal(admin.update(cookie.replace(/.$/, (c) => (c === "A" ? "B" : "A")), { launched: false }).status, 401, "tampered cookie");
  for (let i = 0; i < 8; i++) await admin.login("2.2.2.2", "bad");
  assert.equal((await admin.login("2.2.2.2", "correct horse battery")).status, 429);
});

test("admin: not configured without ADMIN_HASH", async () => {
  const admin = createAdmin({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "arrhon-admin-")), env: {} });
  assert.equal((await admin.login("1", "x")).status, 503);
});

test("admin: config validation", () => {
  assert.equal(validateConfig({ ca: "0x123" }, DEFAULT_CONFIG).ok, false);
  assert.equal(validateConfig({ buyUrl: "javascript:alert(1)" }, DEFAULT_CONFIG).ok, false);
  assert.equal(validateConfig({ buyUrl: "http://plain.example" }, DEFAULT_CONFIG).ok, false);
  assert.equal(validateConfig({ x: "https://x.com/arrhon" }, DEFAULT_CONFIG).ok, true);
  assert.equal(validateConfig({ launched: "yes" }, DEFAULT_CONFIG).value.launched, false, "only boolean true switches it on");
});

test("bonds: post validation rejects bad input before touching the fork", () => {
  const good = { token: "0xb2557939e768b0D7Eb14e11265448814AA954737", eth: "0.5", pledgePct: 50, unlockAt: 1_900_000_000 };
  assert.equal(validatePost(good).pledgePct, 50);
  const bad = [
    { ...good, token: "0x12" },
    { ...good, eth: "-1" },
    { ...good, eth: "0.0001" },
    { ...good, eth: "1e3" },
    { ...good, eth: "1000" },
    { ...good, unlockAt: "soon" },
    { ...good, pledgePct: 0 },
    { ...good, pledgePct: 101 },
    { token: good.token, eth: "1", unlockAt: 1_900_000_000, pledge: "12abc" },
    null,
  ];
  for (const b of bad) assert.throws(() => validatePost(b), UserError, JSON.stringify(b));
});

test("limiter: blocks after max in the window", () => {
  const l = createLimiter({ max: 3, windowMs: 60_000 });
  assert.deepEqual([1, 2, 3, 4].map(() => l.take("ip")), [true, true, true, false]);
  assert.equal(l.take("other"), true);
});

// ---------------------------------------------------------------- AUDIT 1 regressions
import { startProxy } from "../server/proxy.mjs";
import { createRpc, RpcError } from "../cli/lib/rpc.mjs";

test("audit1: the read-only proxy refuses any request that carries a browser Origin", async () => {
  const { server } = await startProxy({ port: 0, upstream: "http://127.0.0.1:9" });
  const { port } = server.address();
  try {
    const r = await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ id: 1, method: "eth_chainId" }) });
    assert.equal(r.status, 403);
  } finally {
    server.close();
  }
});

test("audit1: read-only RPC client allows only listed read methods", async () => {
  const rpc = createRpc("http://127.0.0.1:9", { readOnly: true, retries: 0, timeoutMs: 500 });
  for (const m of ["eth_signTypedData_v4", "eth_sendRawTransactionConditional", "anvil_setBalance", "debug_traceCall", "wallet_sendCalls"]) {
    await assert.rejects(rpc.call(m), (e) => e instanceof RpcError && /read-only/.test(e.message), m);
  }
});

test("audit1: unlockAt outside a sane unix range is a 400, not a 500", () => {
  const base = { token: "0x" + "1".repeat(40), eth: "0.5", pledgePct: 100 };
  for (const unlockAt of [-1, 2 ** 41, 1.5]) assert.throws(() => validatePost({ ...base, unlockAt }), UserError);
});

test("audit1: a malformed SESSION_SECRET does not become a weak HMAC key", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arrhon-admin-"));
  const env = { ADMIN_HASH: hashOf("pw-123456"), SESSION_SECRET: "short" };
  const a = createAdmin({ dataDir: dir, env });
  const b = createAdmin({ dataDir: dir, env });
  const cookie = (await a.login("1.1.1.1", "pw-123456")).setCookie.split(";")[0];
  assert.equal(a.valid(cookie), true);
  assert.equal(b.valid(cookie), false, "two instances with the same bad secret must not share a predictable key");
});

test("audit2: parallel wrong-password guesses share the login limit (async scrypt)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arrhon-admin-"));
  const a = createAdmin({ dataDir: dir, env: { ADMIN_HASH: hashOf("pw-123456") } });
  const res = await Promise.all(Array.from({ length: 20 }, () => a.login("3.3.3.3", "bad")));
  assert.equal(res.filter((r) => r.status === 401).length, 8);
  assert.equal(res.filter((r) => r.status === 429).length, 12);
});
