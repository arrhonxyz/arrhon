// Bond board: every bond on the fork, with a Check button anyone can press (slash runs as a call first; it is only
// sent when it would succeed). Used on / (top N) and /bonds (all).
import { $, api, h, fmtAmount, fmtLeft, short, setMsg, explain } from "./core.js";

export function board(root, { onSlash, onLoad } = {}) {
  if (!root) return null;
  const rows = $("[data-rows]", root);
  const msg = $("[data-msg]", root);
  const totals = $("[data-totals]", root);
  const limit = Number(root.dataset.limit || 0);

  async function check(b, btn) {
    btn.disabled = true;
    btn.textContent = "Checking";
    try {
      const r = await api(`/api/bonds/${b.id}/check`, {});
      if (r.sent) {
        setMsg(msg, `Bond #${b.id} slashed: ${r.trace.buy.ethSpent} ETH bought ${fmtAmount(r.trace.burn.tokensBurned)} ${b.symbol} on the ${r.trace.buy.route}, sent to 0x…dEaD. Tx ${short(r.trace.tx)} on the fork.`);
        onSlash?.(r);
        document.dispatchEvent(new CustomEvent("arrhon:slash", { detail: r.trace }));
      } else {
        const why = r.reason?.name === "StillHolding" ? `the dev still holds ${fmtAmount(b.devBalance)} of ${fmtAmount(b.pledge)} pledged` : r.reason?.name || "not slashable";
        setMsg(msg, `Bond #${b.id} holds: ${why}. Nothing was sent.`);
      }
      await load();
    } catch (e) {
      setMsg(msg, explain(e), true);
      btn.disabled = false;
      btn.textContent = "Check now";
    }
  }

  function row(b) {
    const btn = h("button", { class: "chk", type: "button", disabled: b.status !== "holding" ? true : null }, b.status === "holding" ? "Check now" : "Closed");
    btn.addEventListener("click", () => check(b, btn));
    return h("tr", { "data-status": b.status },
      h("td", {}, h("span", { class: "sym" }, b.symbol), b.pq ? h("span", { class: "pq-tag", title: "Post-quantum release key (WOTS+)" }, "PQ") : null, " ", h("span", { class: "num dim hide-s" }, short(b.token))),
      h("td", { class: "num" }, b.ethAtStake),
      h("td", { class: "num hide-s" }, `${fmtAmount(b.pledge)} `, h("span", { class: "dim" }, `(holds ${fmtAmount(b.devBalance)})`)),
      h("td", { class: "num" }, b.status === "holding" ? fmtLeft(b.secondsLeft) : "-"),
      h("td", {}, h("span", { class: `status ${b.status}` }, b.status)),
      h("td", {}, btn));
  }

  let retry = null;
  async function load() {
    clearTimeout(retry);
    try {
      const j = await api("/api/bonds");
      onLoad?.(j);
      const list = limit ? j.bonds.slice(0, limit) : j.bonds;
      rows.replaceChildren(...(list.length ? list.map(row) : [h("tr", {}, h("td", { colspan: 6, class: "dim" }, "No bonds on the fork yet. Post one."))]));
      if (totals) totals.textContent = `${j.totals.count} bonds, ${j.totals.holding} holding, ${j.totals.slashed} slashed, ${j.totals.released} released. ${j.totals.ethHolding} ETH at stake, ${j.totals.reserveEth} ETH in the reserve.`;
      return j;
    } catch (e) {
      rows.replaceChildren(h("tr", {}, h("td", { colspan: 6, class: "dim" }, e.status === 503 ? `${e.message}. Retrying while it boots.` : e.message)));
      if (e.status === 503 || e.status === 0) retry = setTimeout(load, 8000);
      return null;
    }
  }

  load();
  return { load };
}
