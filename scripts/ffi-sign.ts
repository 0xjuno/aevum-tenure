// Foundry FFI helper for tests: node scripts/ffi-sign.ts <keyName> <digest>
// Prints abi.encode(bytes publicKey, bytes signature) as hex. Keys come from public BIP-39 test phrases
// only, so nothing secret is involved. keyName: employer | standin | rotate | other
import { encodeAbiParameters, toHex, type Hex } from "viem";
import { keyFromMnemonic, signDigest } from "./lib/mldsa.ts";

const PHRASES: Record<string, string> = {
  employer: Array(17).fill("abandon").join(" ") + " agent",
  standin: Array(17).fill("zoo").join(" ") + " when",
  rotate: "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal will",
  other: "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter always",
};

const [name, digest] = process.argv.slice(2);
const phrase = PHRASES[name];
if (!phrase || !/^0x[0-9a-fA-F]{64}$/.test(digest ?? "")) {
  process.stderr.write("usage: ffi-sign.ts <employer|standin|rotate|other> <0x digest>\n");
  process.exit(1);
}
const key = keyFromMnemonic(phrase);
const sig = digest === "0x" + "00".repeat(32) ? ("0x" as Hex) : signDigest(digest as Hex, key.secretKey);
process.stdout.write(encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [toHex(key.publicKey), sig]));
