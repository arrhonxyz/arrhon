// Home "Release key" demo: a real WOTS+ round trip on the local fork.
// The seed is made here (crypto.getRandomValues) and stays in this tab; the server only sees the key hash, the public
// seed and the signature, posts the bond on the fork and has a keeper wallet submit releasePQ.
import { $, api, h, short, explain } from "./core.js";
import { keyOf, sign, keyFromSig, releaseDigest, fromHex, toHex, SIG_BYTES } from "../../../server/wots.mjs";

const fmt = (n) => Number(n).toLocaleString("en-US");
const ms = (t0) => `${Math.max(1, Math.round(performance.now() - t0))} ms`;

export function pqDemo(root) {
  if (!root) return;
  const btn = (k) => $(`[data-pq="${k}"]`, root);
  const out = (k) => $(`[data-out="${k}"]`, root);
  const msg = $("[data-pq-msg]", root);
  const s = {}; // seed, key, bond, sig
  const say = (text, err = false) => { msg.textContent = text; msg.classList.toggle("err", err); };
  const done = (k, ...nodes) => { out(k).replaceChildren(...nodes); root.querySelector(`[data-pq-step="${k}"]`).dataset.done = "1"; };
  const kv = (k, v) => h("span", { class: "pq-kv" }, h("b", {}, k), " ", h("span", { class: "num" }, v));

  async function run(k, fn) {
    const b = btn(k);
    b.disabled = true;
    say("");
    try {
      await fn();
    } catch (e) {
      say(explain(e), true);
      b.disabled = false;
    }
  }

  btn("key").addEventListener("click", () => run("key", async () => {
    s.seed = crypto.getRandomValues(new Uint8Array(32));
    const t0 = performance.now();
    s.key = keyOf(s.seed, 0);
    // a fresh recipient address, made here too: the signature names it, nobody else can redirect the ETH
    s.recipient = toHex(crypto.getRandomValues(new Uint8Array(20)));
    done("key", kv("Key hash", short(s.key.pqKey)), kv("Built in", ms(t0)), kv("Recipient", short(s.recipient)), h("span", { class: "note" }, "The seed stays in this tab. Reload and it is gone."));
    btn("post").disabled = false;
  }));

  btn("post").addEventListener("click", () => run("post", async () => {
    say("Posting on the fork…");
    const r = await api("/api/pq/post", { pqKey: s.key.pqKey, recipient: s.recipient });
    s.bond = r;
    const mine = releaseDigest({ chainId: r.chainId, bond: r.bondContract, id: r.id, recipient: s.recipient, nonce: r.nonce });
    const match = mine.toLowerCase() === String(r.digest).toLowerCase();
    if (!match) throw new Error("The digest computed here differs from the contract's. Not signing.");
    done("post", kv("Bond", `#${r.id} ${r.bond.symbol}`), kv("Posted by", short(r.impersonated)), kv("Gas", fmt(r.postGas)),
      h("span", { class: "note" }, `Your browser and the contract compute the same message: ${short(mine)}. Fork clock moved ${Math.round(r.forkClock.movedSeconds / 60)} min, past the unlock date.`));
    say("");
    btn("sign").disabled = false;
  }));

  btn("sign").addEventListener("click", () => run("sign", async () => {
    const d = releaseDigest({ chainId: s.bond.chainId, bond: s.bond.bondContract, id: s.bond.id, recipient: s.recipient, nonce: s.bond.nonce });
    const t0 = performance.now();
    s.sig = sign(s.seed, 0, d);
    const took = ms(t0);
    const ok = keyFromSig(d, s.sig, s.key.pubSeed, 0) === s.key.pqKey;
    done("sign", kv("Signature", `${fmt(SIG_BYTES)} bytes`), kv("Chains", "67"), kv("Signed in", took), kv("Checks out here", ok ? "yes" : "no"),
      h("span", { class: "note sig" }, s.sig[0].slice(0, 26) + "…"));
    btn("send").disabled = false;
    btn("forge").disabled = false;
  }));

  const release = (sig) => api(`/api/pq/release/${s.bond.id}`, { recipient: s.recipient, pubSeed: s.key.pubSeed, sig });

  btn("send").addEventListener("click", () => run("send", async () => {
    say("Sending releasePQ on the fork…");
    const r = await release(s.sig);
    if (!r.released) throw new Error(`The contract refused: ${r.reason.name}(${(r.reason.args || []).join(", ")})`);
    const t = r.trace;
    done("send", kv("Verified on chain", "yes"), kv("Gas used", fmt(t.gasUsed)), kv("Calldata", `${fmt(t.calldataBytes)} bytes`),
      kv("Recipient got", `${t.recipientGot} ETH`), h("span", { class: "note" }, `Submitted by keeper ${short(t.submitter)} (ECDSA, gas only). Tx ${short(t.tx)}.`));
    say(`Bond #${s.bond.id} released by a WOTS+ signature on the local fork.`);
    btn("forge").disabled = true;
    btn("replay").disabled = false;
  }));

  btn("forge").addEventListener("click", () => run("forge", async () => {
    const bad = [...s.sig];
    const b = fromHex(bad[7]);
    b[31] ^= 1;
    bad[7] = toHex(b);
    const r = await release(bad);
    say(r.released ? "Unexpected: a tampered signature was accepted." : `Refused on the fork: ${r.reason.name}. Nothing was sent; the real signature still works.`, r.released);
    btn("forge").disabled = false;
  }));

  btn("replay").addEventListener("click", () => run("replay", async () => {
    const r = await release(s.sig);
    say(r.released ? "Unexpected: the replay was accepted." : `Refused on the fork: ${r.reason.name}(${(r.reason.args || []).join(", ")}). The key has signed once and the bond is closed.`, r.released);
  }));
}
