// /status: every data source, last answer and error; refreshes every 15 s while visible.
import { $, api, boot, h, setMsg, utc } from "./lib/core.js";

boot();
async function load() {
  try {
    const s = await api("/api/status");
    $("[data-now]").textContent = `checked ${utc(s.now)}`;
    $("[data-status-rows]").replaceChildren(...s.sources.map((x) => h("tr", {},
      h("td", {}, x.name, h("br"), h("span", { class: "num dim" }, x.url)),
      h("td", {}, h("span", { class: x.ok ? "pill" : "pill bad" }, x.ok ? "ok" : "down")),
      h("td", { class: "num hide-s" }, utc(x.lastOkAt)),
      h("td", { class: "num" }, x.error ? `error: ${x.error}` : x.detail || "-"))));
    setMsg($("[data-msg]"), "");
  } catch (e) {
    setMsg($("[data-msg]"), e.message, true);
  }
}
load();
setInterval(() => { if (!document.hidden) load(); }, 15_000);
