// POST A BOND form, wired to the fork API (POST /api/bonds). Suggests recent Pons coins whose dev still holds a bag.
import { $, api, h, fmtAmount, short, setMsg, explain } from "./core.js";
import { keyOf, toHex } from "../../../server/wots.mjs";

// A post-quantum release key (WOTS+) is the default: the seed is made here and handed to the user as a file once.
function keyFile(seed, key, bond, contracts) {
  const body = JSON.stringify({
    warning: "ARRHON post-quantum release key. Anyone with this seed can release this bond to any address after the unlock date. Keep it offline. Each key signs once.",
    seed: toHex(seed), pqKey: key.pqKey, pubSeed: key.pubSeed, nonce: 0, bondId: bond.id, bondContract: contracts?.bond || null,
    chainId: 4663, network: "local fork demo", unlockUtc: bond.unlockUtc,
  }, null, 2);
  return URL.createObjectURL(new Blob([body], { type: "application/json" }));
}

export function postForm(form) {
  if (!form) return;
  const msg = $("[data-msg]", form);
  const unlock = form.elements.unlock;
  const pad = (n) => String(n).padStart(2, "0");
  const toLocal = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  unlock.value = toLocal(new Date(Date.now() + 7 * 86400e3));
  unlock.min = toLocal(new Date(Date.now() + 3600e3 + 60e3));
  unlock.max = toLocal(new Date(Date.now() + 364 * 86400e3));

  api("/api/demo-coins").then((j) => {
    $("#recent-coins")?.replaceChildren(...j.coins.map((c) => h("option", { value: c.token }, `${c.symbol}`)));
    if (!form.elements.token.value && j.coins[0]) form.elements.token.placeholder = `${j.coins[0].token}  (${j.coins[0].symbol})`;
  }).catch(() => {});

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const token = form.elements.token.value.trim() || form.elements.token.placeholder.split(" ")[0];
    const eth = form.elements.eth.value.trim();
    const unlockAt = Math.floor(Date.parse(unlock.value + ":00Z") / 1000);
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return setMsg(msg, "Token contract: a 0x address with 40 hex characters.", true);
    if (!/^\d{1,4}(\.\d{1,18})?$/.test(eth) || Number(eth) < 0.001) return setMsg(msg, "ETH bond: at least 0.001, for example 0.5.", true);
    if (!Number.isFinite(unlockAt)) return setMsg(msg, "Pick an unlock date.", true);
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    setMsg(msg, "Posting on the fork…");
    try {
      const pq = form.elements.pq?.checked;
      const seed = pq ? crypto.getRandomValues(new Uint8Array(32)) : null;
      const key = pq ? keyOf(seed, 0) : null;
      const r = await api("/api/bonds", { token, eth, pledgePct: Number(form.elements.pledgePct.value), unlockAt, ...(pq ? { pqKey: key.pqKey } : {}) });
      const b = r.bond;
      msg.replaceChildren(
        `Bond #${b.id} posted on the fork by ${short(r.impersonated)}: ${b.ethAtStake} ETH against ${fmtAmount(b.pledge)} ${b.symbol}, unlocks ${b.unlockUtc.slice(0, 16).replace("T", " ")} UTC. `,
        h("a", { href: "/bonds" }, "See it on the board"), ".",
        ...(pq ? [" Release key ", h("span", { class: "num" }, short(key.pqKey)), ": ", h("a", { href: keyFile(seed, key, b, (await api("/api/status").catch(() => ({}))).deployment), download: `arrhon-release-key-bond-${b.id}.json` }, "download the key file"), " now. It is not stored anywhere else."] : []));
      msg.classList.remove("err");
      document.dispatchEvent(new CustomEvent("arrhon:posted", { detail: b }));
    } catch (e) {
      setMsg(msg, explain(e), true);
    } finally {
      btn.disabled = false;
    }
  });
}
