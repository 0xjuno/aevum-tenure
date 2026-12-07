// Copies the compiled ABIs and bytecode from out/ to abi/ so scripts and the dashboard work without forge.
import { readFileSync } from "node:fs";
import { root, writeJson } from "./lib/contracts.ts";

for (const name of ["MigrationAuthority", "PayrollVault"]) {
  const j = JSON.parse(readFileSync(root("out", `${name}.sol`, `${name}.json`), "utf8"));
  writeJson(root("abi", `${name}.json`), { abi: j.abi, bytecode: j.bytecode.object });
  console.log(`abi/${name}.json`);
}
