// Fills the generated blocks of README.md from the result files, so no hash or number is typed by hand.
//   node scripts/readme-evidence.ts [results/<run>.json]   (default: newest testnet run)
// Blocks: <!-- gen:contracts -->, <!-- gen:run -->, <!-- gen:checks -->, <!-- gen:tests --> ... <!-- /gen -->
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { root } from "./lib/contracts.ts";

const EXP = "https://explorer-test.qday.info";
const given = process.argv[2];
const dir = root("results");
const newest = readdirSync(dir).filter((f) => /^44005-.*\.json$/.test(f)).map((f) => ({ f, t: statSync(root("results", f)).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.f;
const file = given ?? (newest ? root("results", newest) : undefined);
if (!file) throw new Error("no testnet result yet");
const run = JSON.parse(readFileSync(file, "utf8"));
const testnet = run.network === "testnet";
const t8 = (u: string | number) => (Number(u) / 1e6).toFixed(2);
const link = (h: string, kind = "tx") => (testnet ? `[\`${h.slice(0, 10)}…${h.slice(-6)}\`](${EXP}/${kind}/${h})` : `\`${h.slice(0, 10)}…${h.slice(-6)}\``);
const dep = run.deployment;

const contracts = [
  "| Contract | Address | Deploy tx | Note |", "|---|---|---|---|",
  `| ML-DSA-65 verifier | ${link(dep.verifier.address, "address")} | ${dep.verifier.deployTx ? link(dep.verifier.deployTx) : "already deployed at this CREATE2 address"} | eth-act/ml-dsa-fv v3, unmodified, ${dep.verifier.bytes} bytes; runtime equals \`verifier/mldsa65_v3_runtime.hex\` |`,
  `| MigrationAuthority | ${link(dep.authority.address, "address")} | ${link(dep.authority.deployTx)} | time lock ${dep.time.timelock} s, reveal window ${dep.time.reveal} s (demo clock) |`,
  `| PayrollVault A | ${link(dep.vaults.A.address, "address")} | ${link(dep.vaults.A.deployTx)} | the employer that migrates, funded ${t8(dep.vaults.A.funded)} tUSD8 |`,
  `| PayrollVault B | ${link(dep.vaults.B.address, "address")} | ${link(dep.vaults.B.deployTx)} | an employer with no commit, funded ${t8(dep.vaults.B.funded)} tUSD8 |`,
  `| tUSD8 | ${link(dep.tusd8, "address")} | | QDay test stablecoin |`,
].join("\n");

const scenes: Record<number, string> = { 1: "Setup", 2: "Race", 3: "Hybrid on" };
const t0 = run.steps.find((s: any) => s.key === "commitE")?.time ?? run.steps[0].time;
const rows = run.steps.map((s: any) => {
  const r = s.status === "reverted" ? `refused: \`${s.revert}\`` : (s.events.map((e: any) => e.name).filter((n: string) => !["Transfer", "ActionExecuted"].includes(n)).join(", ") || "ok");
  return `| ${scenes[s.scene] ?? ""} | ${s.time - t0 >= 0 ? "+" : ""}${s.time - t0} s | ${s.actor} | ${s.label} | ${r} | ${Number(s.gasUsed).toLocaleString("en-US")} | ${link(s.hash)} |`;
});
const runTable = ["| Step | Time | Actor | What | Result | Gas | Tx |", "|---|---|---|---|---|---|---|", ...rows].join("\n");

const c = run.checks;
const checks = [
  `- Months paid on time: ${c.monthsPaidA} (${c.paymentsA} transfers to 3 contractors).`,
  `- Vault A balance ${t8(c.vaultA.startBalance)} to ${t8(c.vaultA.endBalance)} tUSD8, down by exactly the ${t8(c.vaultA.paidByAgent)} paid (${c.vaultA.balanceMovedOnlyByPay ? "checked" : "MISMATCH"}).`,
  `- tUSD8 transfers inside migration and stand-in transactions: ${c.tusd8TransfersInMigrationTxs}.`,
  `- Payee 1 address unchanged: ${c.payee0Unchanged ? "yes" : "no"}. Final mode of the employer: ${c.finalMode}.`,
  `- Refused or voided as intended: ${c.refusedAsExpected.map((x: any) => (x.revert ? x.revert : x.events.join("+"))).join(", ")}.`,
].join("\n");

let tests = "";
try {
  const t = JSON.parse(readFileSync(root("dashboard", "data", "tests.json"), "utf8"));
  tests = `- ${t.passed} of ${t.forge} Foundry tests pass, ${t.attacks} of them attacks run against the real verifier bytecode with real ML-DSA-65 signatures.\n- ${t.raceRuns.toLocaleString("en-US")} fuzzed orderings of the commit race: the owner's key always wins, the payee never changes, every month is paid once.\n- 48 monthly payments at production values (30-day month and time lock) ${t.months48OnAevumCopy ? "pass on a local copy of Aevum with the real tUSD8" : "pass locally"}.\n- ${t.sdkVector} checks that our key derivation matches QDay's Go SDK test vector byte for byte.`;
} catch { tests = ""; }

let md = readFileSync(root("README.md"), "utf8");
const put = (name: string, body: string) => {
  const re = new RegExp(`(<!-- gen:${name} -->)[\\s\\S]*?(<!-- /gen -->)`);
  if (!re.test(md)) throw new Error(`README has no gen:${name} block`);
  md = md.replace(re, `$1\n${body}\n$2`);
};
put("contracts", contracts);
put("run", runTable);
put("checks", checks);
if (tests) put("tests", tests);
writeFileSync(root("README.md"), md);
console.log(`README.md filled from ${file}`);
