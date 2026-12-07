import { getAddress, keccak256, toHex } from "viem";

// Demo time axis: 60 seconds stand for one month. Production values are 30 days each.
export const DEMO = { period: 60n, timelock: 60n, reveal: 60n, months: 48 };
export const PAY_A = [40_000n, 30_000n, 20_000n]; // tUSD8 base units (6 decimals) per month: 0.04, 0.03, 0.02
export const PAY_B = [10_000n];
// Vault B pays one contractor; the address is derived from a fixed label (no key exists for it).
export const PAYEE_B = getAddress("0x" + keccak256(toHex("tenure demo vault B payee")).slice(-40));

// Contractor 3's new address in step 3 (a legitimate hybrid-signed change); derived from a fixed label.
export const PAYEE_C_NEW = getAddress("0x" + keccak256(toHex("tenure demo contractor 3 new address")).slice(-40));
