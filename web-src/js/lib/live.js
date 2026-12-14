// Live numbers: Robinhood Chain block (polled every 4 s while visible) and the cached Pons dev-sell research.
import { $, $$, api, utc } from "./core.js";

export function liveBlock() {
  const els = $$("[data-live-block]");
  if (!els.length) return;
  let timer = null;
  const tick = async () => {
    try {
      const b = await api("/api/live-block");
      els.forEach((el) => (el.textContent = b.number.toLocaleString("en-US")));
    } catch {
      els.forEach((el) => (el.textContent = "offline"));
    }
  };
  const run = () => { clearInterval(timer); if (!document.hidden) { tick(); timer = setInterval(tick, 4000); } };
  document.addEventListener("visibilitychange", run);
  run();
}

export async function research() {
  const pct = $$("[data-hook-pct]");
  const meta = $$("[data-hook-meta]");
  if (!pct.length && !$("[data-research]")) return null;
  for (let i = 0; i < 20; i++) {
    try {
      const r = await api("/api/research");
      if (r.pctSold1h === null || r.pctSold1h === undefined) throw new Error("no sample yet");
      pct.forEach((el) => { el.textContent = ""; el.append(String(r.pctSold1h), Object.assign(document.createElement("small"), { textContent: "%" })); });
      meta.forEach((el) => (el.textContent = `${r.devsWithBag} dev wallets, ${r.launchesScanned} launches, computed ${utc(r.computedAt)}`));
      return r;
    } catch {
      meta.forEach((el) => (el.textContent = "computing from Pons and Robinhood Chain…"));
      await new Promise((t) => setTimeout(t, 6000));
    }
  }
  pct.forEach((el) => (el.textContent = "n/a"));
  return null;
}
