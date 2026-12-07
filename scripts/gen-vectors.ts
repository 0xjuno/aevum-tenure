// Random ML-DSA-65 vectors for test/VerifierShanghai.t.sol: one line per vector, hex of pk || sig || 32-byte msg,
// then a marker 1 (valid) or 0 (tampered). Random keys from fresh seeds; nothing here is a real key.
//   node scripts/gen-vectors.ts [count]
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { root } from "./lib/contracts.ts";

const n = Number(process.argv[2] ?? 64);
const hex = (u: Uint8Array) => Buffer.from(u).toString("hex");
const lines: string[] = [];
for (let i = 0; i < n; i++) {
  const k = ml_dsa65.keygen(randomBytes(32));
  const msg = randomBytes(32);
  const sig = ml_dsa65.sign(msg, k.secretKey);
  const valid = i % 8 !== 7;
  if (!valid) sig[(i * 37) % sig.length] ^= 1;
  lines.push(`0x${hex(k.publicKey)}${hex(sig)}${hex(msg)} ${valid ? 1 : 0}`);
}
writeFileSync(root("test", "vectors", "mldsa65_random.txt"), lines.join("\n") + "\n");
console.log(`wrote ${n} vectors (${lines.filter((l) => l.endsWith(" 1")).length} valid)`);
