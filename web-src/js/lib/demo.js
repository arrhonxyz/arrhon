// Try-it demo on the local fork: pick a recent real Pons coin, post a bond as its (impersonated) deployer, move the
// bag, slash. Every number shown is read back from the fork. Fires "arrhon:slash" so the 3D shackle can snap open.
import { $, api, h, fmtAmount, short, setMsg, explain } from "./core.js";

export function demo(root) {
  if (!root) return;
  const sel = $("[data-coin]", root);
  const btnPost = $("[data-post]", root), btnMove = $("[data-move]", root), btnSlash = $("[data-slash]", root);
  const msg = $("[data-msg]", root);
  const t = (k, v, hit = false) => { const el = $(`[data-t="${k}"]`, root); el.textContent = v; el.classList.toggle("hit", hit); };
  const step = (n, cls) => root.querySelector(`[data-step="${n}"]`)?.classList.add(cls);
  let coins = [];
  let bond = null;

  const busy = (btn, label) => { btn.disabled = true; btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = label; };
  const idle = (btn, enabled) => { btn.disabled = !enabled; if (btn.dataset.label) btn.textContent = btn.dataset.label; };

  async function loadCoins() {
    for (let i = 0; ; i++) {
      try {
        coins = (await api("/api/demo-coins")).coins;
        if (!coins.length) throw new Error("no recent coin with a dev bag right now");
        sel.replaceChildren(...coins.map((c, k) => h("option", { value: k }, `${c.symbol}  ${c.stage === "curve" ? "on the curve" : "on its pool"}  ${short(c.token)}`)));
        btnPost.disabled = false;
        return;
      } catch (e) {
        sel.replaceChildren(h("option", {}, e.status === 503 ? "The fork is booting…" : "No coin available"));
        if (e.status !== 503) { setMsg(msg, e.message, true); return; }
        await new Promise((r) => setTimeout(r, Math.min(15_000, 4000 + i * 1000)));
      }
    }
  }

  btnPost.addEventListener("click", async () => {
    const c = coins[Number(sel.value)];
    if (!c) return;
    root.querySelectorAll(".step").forEach((s) => s.classList.remove("done", "burnt"));
    busy(btnPost, "Posting");
    setMsg(msg, `Posting as ${short(c.dev)}, the real deployer of ${c.symbol}, on the fork…`);
    try {
      const unlockAt = Math.floor(Date.now() / 1000) + 3 * 86400;
      const r = await api("/api/bonds", { token: c.token, eth: "0.5", pledgePct: 100, unlockAt });
      bond = r.bond;
      step(1, "done");
      t("check", `bond #${bond.id}: dev holds ${fmtAmount(bond.devBalance)} ${bond.symbol}, pledged ${fmtAmount(bond.pledge)}. Holding.`);
      t("buy", "-");
      t("burn", "-");
      t("tx", `${short(r.trace.tx)} block ${r.trace.block}, gas ${r.trace.gasUsed.toLocaleString("en-US")}`);
      setMsg(msg, `Bond #${bond.id} posted: ${bond.ethAtStake} ETH at stake (1% went to the reserve). Try Slash now: it will refuse, the bag has not moved.`);
      document.dispatchEvent(new CustomEvent("arrhon:posted", { detail: bond }));
      idle(btnPost, false);
      btnMove.disabled = false;
      btnSlash.disabled = false;
    } catch (e) {
      setMsg(msg, explain(e), true);
      idle(btnPost, true);
    }
  });

  btnMove.addEventListener("click", async () => {
    if (!bond) return;
    busy(btnMove, "Moving");
    try {
      const r = await api(`/api/bonds/${bond.id}/move`, { pct: 30 });
      bond = r.bond;
      step(2, "done");
      t("check", `dev balance ${fmtAmount(r.trace.devBalanceBefore)} -> ${fmtAmount(r.trace.devBalanceAfter)}, pledge ${fmtAmount(r.trace.pledge)}. Below the pledge.`, true);
      t("tx", `${short(r.trace.txs.at(-1))} block ${r.trace.block}`);
      setMsg(msg, `The dev ${r.trace.how} (30% of the bag). The tripwire is live: anyone can slash bond #${bond.id}.`);
      idle(btnMove, false);
    } catch (e) {
      setMsg(msg, explain(e), true);
      idle(btnMove, true);
    }
  });

  btnSlash.addEventListener("click", async () => {
    if (!bond) return;
    busy(btnSlash, "Checking");
    try {
      const r = await api(`/api/bonds/${bond.id}/check`, {});
      if (!r.sent) {
        const why = r.reason?.name === "StillHolding" ? "the dev still holds the whole pledge" : r.reason?.name;
        setMsg(msg, `Slash refused by the contract: ${why}. Nothing was sent. Move the bag first.`);
        idle(btnSlash, true);
        return;
      }
      const tr = r.trace;
      bond = r.bond;
      step(3, "burnt");
      t("check", `balanceOf(dev) ${fmtAmount(tr.balanceCheck.devBalance)} < pledge ${fmtAmount(tr.balanceCheck.pledge)}`, true);
      t("buy", `${tr.buy.ethSpent} ETH on the ${tr.buy.route}, min-out ${fmtAmount(tr.buy.minBurned)}`);
      t("burn", `${fmtAmount(tr.burn.tokensBurned)} ${bond.symbol} to 0x…dEaD (dead held ${fmtAmount(tr.burn.deadBefore)}, now ${fmtAmount(tr.burn.deadAfter)})`, true);
      t("tx", `${short(tr.tx)} block ${tr.block}, gas ${tr.gasUsed.toLocaleString("en-US")}`);
      setMsg(msg, `Slashed. The bond bought ${bond.symbol} and burned it. Pick another coin to run it again.`);
      idle(btnSlash, false);
      document.dispatchEvent(new CustomEvent("arrhon:slash", { detail: tr }));
      btnPost.disabled = false;
    } catch (e) {
      setMsg(msg, explain(e), true);
      idle(btnSlash, true);
    }
  });

  loadCoins();
}
