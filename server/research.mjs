// Live Pons dev-sell research for the website: the computation lives in cli/lib/research.mjs (shared with the
// `arrhon research` command); this file adds the cache in data/research.json. Aggregate only, no per-coin output.
import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "./env.mjs";
import { createResearch } from "../cli/lib/research.mjs";

export const RESEARCH_FILE = path.join(CONFIG.dataDir, "research.json");
const research = createResearch({ rpcUrl: CONFIG.liveRpc, ponsApi: CONFIG.ponsApi });

export const computeResearch = (opts) => research.compute(opts);

export function readResearch() {
  try {
    return JSON.parse(fs.readFileSync(RESEARCH_FILE, "utf8"));
  } catch {
    return null;
  }
}

export function writeResearch(r) {
  fs.writeFileSync(RESEARCH_FILE, JSON.stringify(r, null, 2));
}
