import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { concat, getContractAddress, keccak256, toHex, type Hex } from "viem";

// ML-DSA-65 verifier bytecode from eth-act/ml-dsa-fv (Apache-2.0), MlDsaOpt/65/v3/opt.hex, unmodified.
// Interface (EIP-8355 style): calldata = pk (1952) || sig (3309) || message, empty context string.
// Returns one 32-byte word: 1 if FIPS 204 ML-DSA.Verify accepts, 0 otherwise.
const HEX_PATH = fileURLToPath(new URL("../../verifier/mldsa65_v3_runtime.hex", import.meta.url));

export const PK_LEN = 1952;
export const SIG_LEN = 3309;

export function verifierRuntime(): Hex {
  const raw = readFileSync(HEX_PATH, "utf8").trim();
  return (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
}

// Ten-byte constructor that copies the runtime that follows it and returns it.
// PUSH2 len, DUP1, PUSH1 0x0a, PUSH0, CODECOPY, PUSH0, RETURN
export function verifierInitCode(): Hex {
  const runtime = verifierRuntime();
  const len = (runtime.length - 2) / 2;
  const prefix = `0x61${len.toString(16).padStart(4, "0")}80600a5f395ff3` as Hex;
  return concat([prefix, runtime]);
}

// Our own salt, so the deployment is ours and not the existing salt-0 copy at 0x3066...
export const TENURE_SALT = keccak256(toHex("payroll-key-migration.verifier.mldsa65.v3"));

export function predictVerifier(deployer: Hex, salt: Hex = TENURE_SALT): Hex {
  return getContractAddress({ opcode: "CREATE2", from: deployer, salt, bytecode: verifierInitCode() });
}
