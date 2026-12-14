// /app: the try-it demo on the fork plus the full live research breakdown.
import { $, boot, h, utc } from "./lib/core.js";
import { research } from "./lib/live.js";
import { demo } from "./lib/demo.js";

boot();
demo($("[data-demo]"));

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
