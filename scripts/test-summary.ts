// Runs the test suites and writes dashboard/data/tests.json with counts taken from the runner output.
//   node scripts/test-summary.ts          (local)   add --fork to also run the 48-month test on an Aevum copy
import { execSync } from "node:child_process";
import { root, writeJson } from "./lib/contracts.ts";

const sh = (c: string) => execSync(c, { cwd: root(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, env: { ...process.env } });
const j = JSON.parse(sh("forge test --json"));
let forge = 0, passed = 0, attacks = 0, raceRuns = 0, months48 = false;
for (const [suite, r] of Object.entries<any>(j)) {
  for (const [name, t] of Object.entries<any>(r.test_results)) {
    forge++;
    if (t.status === "Success") passed++;
    if (suite.includes("AttacksTest") && name.startsWith("test_A")) attacks++;
    if (name.startsWith("testFuzz_ownerWinsAnyOrder")) raceRuns = t.kind?.Fuzz?.runs ?? 0;
    if (name.startsWith("test_48months")) months48 = t.status === "Success";
  }
}
let forkMonths48 = null as boolean | null;
if (process.argv.includes("--fork")) {
  const f = JSON.parse(execSync("forge test --json --match-contract Timeline48 --fork-url https://rpc-test.qday.info", { cwd: root(), encoding: "utf8", env: { ...process.env, FORK: "1" }, maxBuffer: 64 << 20 }));
  forkMonths48 = Object.values<any>(f).every((r) => Object.values<any>(r.test_results).every((t) => t.status === "Success"));
}
const node = sh("node --test test/sdk-vector.test.ts");
const sdk = Number(/# pass (\d+)/.exec(node)?.[1] ?? /ℹ pass (\d+)/.exec(node)?.[1] ?? 0);
const out = { forge, passed, attacks, raceRuns, months48: forkMonths48 ?? months48, months48OnAevumCopy: forkMonths48, sdkVector: sdk, at: new Date().toISOString() };
writeJson(root("dashboard", "data", "tests.json"), out);
console.log(out);
if (passed !== forge) process.exit(1);
