// Aevum runs Shanghai: Cancun opcodes (TLOAD 0x5c, TSTORE 0x5d, MCOPY 0x5e, BLOBHASH 0x49, BLOBBASEFEE 0x4a)
// deploy but fail at run time. Scan our compiled runtime bytecode, skipping PUSH data, and fail if any appear.
// The verifier bytecode is reported separately: it has two real MCOPY instructions (offsets 14563, 14594) in a
// branch that 32-byte messages never take; test/VerifierShanghai.t.sol checks random vectors under Shanghai.
import { readFileSync } from "node:fs";
import { root } from "./lib/contracts.ts";
import { verifierRuntime } from "./lib/verifier.ts";

const BAD: Record<number, string> = { 0x5c: "TLOAD", 0x5d: "TSTORE", 0x5e: "MCOPY", 0x49: "BLOBHASH", 0x4a: "BLOBBASEFEE" };

function scan(hex: string, solc: boolean) {
  let b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  // solc appends CBOR metadata whose length is in the last two bytes; it is data, not code.
  if (solc) b = b.subarray(0, b.length - 2 - b.readUInt16BE(b.length - 2));
  const found: string[] = [];
  for (let i = 0; i < b.length; i++) {
    const op = b[i];
    if (BAD[op]) found.push(`${BAD[op]}@${i}`);
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f;
  }
  return found;
}

let fail = false;
for (const name of ["MigrationAuthority", "PayrollVault"]) {
  const j = JSON.parse(readFileSync(root("out", `${name}.sol`, `${name}.json`), "utf8"));
  const f = scan(j.deployedBytecode.object, true);
  console.log(`${name}: ${f.length === 0 ? "Shanghai-clean" : "CANCUN OPCODES " + f.join(",")}`);
  if (f.length) fail = true;
}
console.log(`verifier (info only): ${scan(verifierRuntime(), false).length} Cancun-looking bytes in a linear scan`);
process.exit(fail ? 1 : 0);
