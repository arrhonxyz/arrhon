// /app dashboard: fork status, totals, filterable bond board, guided post/move/slash demo, own bond form, research.
import { $, $$, api, boot, h, utc } from "./lib/core.js";
import { liveBlock, research } from "./lib/live.js";
import { board } from "./lib/board.js";
import { demo } from "./lib/demo.js";
import { postForm } from "./lib/postform.js";

boot();
liveBlock();

// fork status chip
const chip = $("[data-fork-chip]"), chipText = $("[data-fork-text]");
async function forkStatus() {
  try {
    const r = await api("/api/health");
    chip.dataset.state = r.fork === "ready" ? "ok" : "wait";
    chipText.textContent = r.fork === "ready" ? "Fork ready" : `Fork ${r.fork}`;
  } catch {
    chip.dataset.state = "down";
    chipText.textContent = "Fork offline";
  }
}
forkStatus();
setInterval(() => !document.hidden && forkStatus(), 10_000);

// totals from the board feed
const kpi = (k, v) => { const el = $(`[data-kpi="${k}"]`); if (el) el.textContent = v; };
const b = board($("[data-board]"), {
  onLoad: (j) => {
    const t = j.totals;
    kpi("count", t.count);
    kpi("eth", t.ethHolding);
    kpi("slashed", t.slashed);
    kpi("reserve", t.reserveEth);
    const sub = $('[data-kpi-sub="count"]');
    if (sub) sub.textContent = `${t.holding} holding, ${t.released} released`;
  },
});
const reload = () => b?.load();
document.addEventListener("arrhon:slash", reload);
document.addEventListener("arrhon:posted", reload);
setInterval(() => !document.hidden && reload(), 20_000);

// board filter tabs
const wrap = $("[data-board-wrap]");
$$("[data-filter-btn]").forEach((btn) => btn.addEventListener("click", () => {
  wrap.dataset.filter = btn.dataset.filterBtn;
  $$("[data-filter-btn]").forEach((x) => x.setAttribute("aria-selected", String(x === btn)));
}));

demo($("[data-demo]"));
postForm($("[data-post-form]"));

const fmtSecs = (s) => (s === null || s === undefined ? "no sale in the sample" : s < 120 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);
research().then((r) => {
  const kv = $("[data-research-kv]");
  if (!r || !kv) return;
  const rows = [
    ["Launches scanned", `${r.launchesScanned} (launched ${utc(r.window.oldestLaunchUtc)} to ${utc(r.window.newestLaunchUtc)})`],
    ["Devs who held their coin", String(r.devsWithBag)],
    ["Sold within 1 h", `${r.sold1h} (${r.pctSold1h}%)`],
    ["Sold within 24 h", `${r.sold24h} (${r.pctSold24h}%)`],
    ["Moved within 1 h", `${r.moved1h} (${r.pctMoved1h}%), sold or sent to another wallet`],
    ["Median time to first sale", fmtSecs(r.medianSecondsToFirstSell)],
    ["Computed", `${utc(r.computedAt)} at Robinhood Chain block ${r.headBlock.toLocaleString("en-US")}`],
  ];
  kv.replaceChildren(...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  const m = $("[data-research-method]");
  if (m) m.textContent = r.method;
});
