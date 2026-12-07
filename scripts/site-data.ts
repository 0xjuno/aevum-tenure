// Copies the run that the dashboard shows into dashboard/data/: the demo result, the migration list and the
// deployment. Default: the newest testnet run; --fork uses the newest local fork run (design and rehearsal).
//   node scripts/site-data.ts [--fork] [results/<file>.json]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { root, writeJson } from "./lib/contracts.ts";

const fork = process.argv.includes("--fork");
const given = process.argv.slice(2).find((a) => a.endsWith(".json"));
const dir = root("results");
const pick = (re: RegExp) => readdirSync(dir).filter((f) => re.test(f)).map((f) => ({ f, t: statSync(root("results", f)).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.f;
const runFile = given ?? pick(fork ? /^fork-440050-.*\.json$/ : /^44005-.*\.json$/);
const listFile = pick(fork ? /^fork-exposure-440050\.json$/ : /^exposure-44005\.json$/);
if (!runFile || !listFile) throw new Error("no result files; run scripts/demo.ts and scripts/exposure.ts first");
const run = JSON.parse(readFileSync(given ? given : root("results", runFile), "utf8"));
const list = JSON.parse(readFileSync(root("results", listFile), "utf8"));
writeJson(root("dashboard", "data", "run.json"), run);
writeJson(root("dashboard", "data", "list.json"), list);
try {
  const scan = JSON.parse(readFileSync(root("results", "aevum-scan-44005.json"), "utf8"));
  writeJson(root("dashboard", "data", "scan.json"), { summary: scan.summary });
} catch { /* scan optional */ }
console.log(`dashboard/data <- ${runFile}, ${listFile}`);
