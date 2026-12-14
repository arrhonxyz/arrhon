// /verify: forge output, gas report, fork deployment, contract source, all read from /api/verify.
import { $, api, boot, h, utc } from "./lib/core.js";

boot();
api("/api/verify").then((v) => {
  $("[data-verify-note]").textContent = v.note;
  $("[data-forge]").textContent = v.forge || "No forge output on the server yet. Run npm run test:forge.";
  $("[data-forge-at]").textContent = v.forgeRanAt ? `Output written ${utc(v.forgeRanAt)}.` : "";
  $("[data-gas]").textContent = v.gas || "No gas report yet.";
  const d = v.deployment;
  $("[data-deploy]").replaceChildren(...(d
    ? [["ArrhonBond", d.bond], ["PonsBurner", d.burner], ["Reserve", d.reserve], ["Deployer (fork)", d.deployer], ["Forked at block", String(d.forkBlock)], ["Deployed", utc(d.deployedAt)]]
    : [["Status", "the local fork is not ready yet"]]).flatMap(([k, val]) => [h("dt", {}, k), h("dd", {}, val)]));
  $("[data-sources]").replaceChildren(...v.contracts.map((c) =>
    h("details", { class: "src" }, h("summary", {}, c.name), h("pre", { class: "out", tabindex: "0" }, c.source))));
}).catch((e) => { $("[data-verify-note]").textContent = e.message; });
