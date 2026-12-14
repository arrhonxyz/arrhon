// /bonds: the full board, totals, contract addresses on the fork; countdowns refresh every 30 s.
import { $, api, boot, h } from "./lib/core.js";
import { board } from "./lib/board.js";

boot();
const b = board($("[data-board]"));
setInterval(() => { if (!document.hidden) b?.load(); }, 30_000);

api("/api/bonds").then((j) => {
  const c = j.contracts;
  const dl = $("[data-contracts]");
  if (!c || !dl) return;
  const rows = [["ArrhonBond", c.bond], ["PonsBurner", c.burner], ["Reserve", c.reserve], ["Forked at block", String(c.forkBlock)], ["Network", j.network]];
  dl.replaceChildren(...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
}).catch(() => {});
