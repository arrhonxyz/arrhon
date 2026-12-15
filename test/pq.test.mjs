// Post-quantum release key (offline): the JS WOTS+ signer (server/wots.mjs) used by the site and the server, the
// committed cross-check vector that PQ.t.sol verifies on chain, and the PQ input validation of the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { keyOf, sign, keyFromSig, releaseDigest, rotateDigest, digits, fromHex, toHex, SIG_BYTES } from "../server/wots.mjs";
import { validatePost, pqDemoPost, pqRelease, UserError } from "../server/bonds.mjs";

const seed = fromHex("0x" + "11".repeat(32));
const ctx = { chainId: 4663, bond: "0x" + "ab".repeat(20), id: 7, recipient: "0x" + "cd".repeat(20), nonce: 0 };

test("wots: a signature recovers the key it was made with, 67 x 32 = 2,144 bytes", () => {
  const k = keyOf(seed, 0);
  const d = releaseDigest(ctx);
  const sig = sign(seed, 0, d);
  assert.equal(sig.length, 67);
  assert.equal(SIG_BYTES, 2144);
  assert.equal(keyFromSig(d, sig, k.pubSeed, 0), k.pqKey);
});

test("wots: a flipped bit, another digest, another nonce or another key do not verify", () => {
  const k = keyOf(seed, 0);
  const d = releaseDigest(ctx);
  const sig = sign(seed, 0, d);
  const bad = [...sig];
  bad[5] = toHex(fromHex(bad[5]).map((x, i) => (i === 31 ? x ^ 1 : x)));
  assert.notEqual(keyFromSig(d, bad, k.pubSeed, 0), k.pqKey);
  assert.notEqual(keyFromSig(releaseDigest({ ...ctx, recipient: "0x" + "ee".repeat(20) }), sig, k.pubSeed, 0), k.pqKey);
  assert.notEqual(keyFromSig(d, sig, k.pubSeed, 1), k.pqKey);
  assert.notEqual(keyOf(seed, 1).pqKey, k.pqKey, "each nonce is a new key");
});

test("wots: digest binds chain id, bond contract, bond id, recipient and nonce", () => {
  const base = releaseDigest(ctx);
  for (const change of [{ chainId: 1 }, { bond: "0x" + "ac".repeat(20) }, { id: 8 }, { recipient: "0x" + "ce".repeat(20) }, { nonce: 1 }]) {
    assert.notEqual(releaseDigest({ ...ctx, ...change }), base, JSON.stringify(change));
  }
  assert.notEqual(rotateDigest({ ...ctx, nextKey: keyOf(seed, 1).pqKey }), base);
});

test("wots: checksum digits make a forgery need a longer chain somewhere", () => {
  const d = digits(fromHex(releaseDigest(ctx)));
  assert.equal(d.length, 67);
  const csum = d.slice(0, 64).reduce((s, x) => s + 15 - x, 0);
  assert.equal((d[64] << 8) | (d[65] << 4) | d[66], csum);
});

test("wots: the committed vector (verified on chain by PQ.t.sol) still matches the JS signer", () => {
  const r = spawnSync(process.execPath, ["scripts/pq-vector.mjs", "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("api: pqKey on POST /api/bonds is optional and must be a non-zero 32-byte hash", () => {
  const ok = { token: "0x" + "12".repeat(20), eth: "0.5", pledgePct: 50, unlockAt: 2_000_000_000 };
  assert.equal(validatePost(ok).pqKey, null);
  assert.equal(validatePost({ ...ok, pqKey: "0x" + "ab".repeat(32) }).pqKey, "0x" + "ab".repeat(32));
  for (const pqKey of ["0x" + "00".repeat(32), "0x1234", 5, "ab".repeat(32)]) assert.throws(() => validatePost({ ...ok, pqKey }), UserError);
});

test("api: PQ demo inputs are checked before anything touches the fork", async () => {
  await assert.rejects(pqDemoPost({ pqKey: "0x00", recipient: ctx.recipient }, async () => []), UserError);
  await assert.rejects(pqDemoPost({ pqKey: "0x" + "ab".repeat(32), recipient: "0x" + "00".repeat(20) }, async () => []), UserError);
  const sig = Array(67).fill("0x" + "ab".repeat(32));
  assert.throws(() => pqRelease(0, { recipient: "nope", pubSeed: "0x" + "ab".repeat(32), sig }), UserError);
  assert.throws(() => pqRelease(0, { recipient: ctx.recipient, pubSeed: "0x" + "ab".repeat(32), sig: sig.slice(1) }), UserError);
  assert.throws(() => pqRelease(0, { recipient: ctx.recipient, pubSeed: "0x12", sig }), UserError);
});
