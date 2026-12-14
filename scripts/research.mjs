// npm run research [-- --sample 200]: recompute the live Pons dev-move numbers and cache them in data/research.json.
import { computeResearch, writeResearch } from "../server/research.mjs";

const i = process.argv.indexOf("--sample");
const sample = i > 0 ? Math.min(1000, Math.max(10, Number(process.argv[i + 1]) || 200)) : 200;
const r = await computeResearch({ sample });
writeResearch(r);
console.log(JSON.stringify(r, null, 2));
