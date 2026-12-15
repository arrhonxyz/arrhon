// npm run test:forge: runs `forge test` in contracts/ against a fork of Robinhood Chain and saves the output for /verify.
// Before the run it picks one recent real coin from the instant-pool factory whose deployer still holds a bag (Pons API
// + read-only balanceOf on the live RPC) and passes it as ARRHON_REAL_COIN, so test_realRecentCoin_postMoveSlash runs
// on a live coin. Forge forks locally: nothing is sent to the chain.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONFIG, ROOT } from "../server/env.mjs";
import { live } from "../server/chain.mjs";

const POOL_FACTORY = "0x134216de473810945cd63d6c874e7a5c42e64ced";
const forge = process.env.FORGE || (fs.existsSync(path.join(os.homedir(), ".foundry", "bin", "forge.exe")) ? path.join(os.homedir(), ".foundry", "bin", "forge.exe") : "forge");

async function pickRealCoin() {
  // up to 6 pages of newest launches: most instant-pool deployers have already sold everything (AUDIT 2)
  let cursor = "";
  for (let page = 0; page < 6; page++) {
    const r = await fetch(`${CONFIG.ponsApi}/launches?sort=newest${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { signal: AbortSignal.timeout(30_000) });
    const j = await r.json();
    for (const it of (j.items || []).filter((i) => i.factory?.toLowerCase() === POOL_FACTORY && i.quote?.isNative)) {
      const data = "0x70a08231" + it.deployer.slice(2).toLowerCase().padStart(64, "0");
      const bal = BigInt(await live.call("eth_call", [{ to: it.address, data }, "latest"]).catch(() => "0x0"));
      if (bal > 10n ** 18n) return it;
    }
    if (!j.nextCursor) break;
    cursor = j.nextCursor;
  }
  return null;
}

const coin = await pickRealCoin().catch(() => null);
const env = { ...process.env, ARRHON_FORK_RPC: process.env.ARRHON_FORK_RPC || CONFIG.liveRpc };
if (coin) env.ARRHON_REAL_COIN = coin.address;
const header = [
  `# forge test, ${new Date().toISOString()}`,
  `# fork: ${env.ARRHON_FORK_RPC} (latest block, local fork in forge)`,
  coin ? `# live coin for test_realRecentCoin_postMoveSlash: ${coin.symbol} ${coin.address} (deployer ${coin.deployer})` : "# no live coin found: test_realRecentCoin_postMoveSlash skipped",
  "",
].join("\n");
const r = spawnSync(forge, ["test", "-vv", "--gas-report"], { cwd: path.join(ROOT, "contracts"), env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const out = (r.stdout || "") + (r.stderr || "");
fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "docs", "forge-test.txt"), header + out.replace(/\x1b\[[0-9;]*m/g, ""));
const gas = out.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).filter((l) => /^[|╭╰├]/.test(l.trim()) || /Contract|Function Name|post|slash|release|buyAndBurn|buyback|Deployment/.test(l));
fs.writeFileSync(path.join(ROOT, "docs", "gas.txt"), gas.join("\n") + "\n");
process.stdout.write(header + out);
process.exit(r.status ?? 1);
