// `npm run eval:slices` : rewrites docs/engineering/EVAL_SLICES.md (the fixed PR slice of every bench).
import fs from "node:fs";
import path from "node:path";
import { slicesDoc } from "../evals/sliceCatalog";

const file = path.join(__dirname, "..", "docs", "engineering", "EVAL_SLICES.md");
fs.writeFileSync(file, slicesDoc());
console.log(`Wrote ${path.relative(process.cwd(), file)}`);
