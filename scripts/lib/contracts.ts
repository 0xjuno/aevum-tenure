import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  createWalletClient, decodeEventLog, http, parseGwei,
  type Abi, type Chain, type Hex, type PublicClient, type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const root = (...p: string[]) => join(ROOT, ...p);

export type Artifact = { abi: Abi; bytecode: Hex };
export function artifact(name: string): Artifact {
  const committed = root("abi", `${name}.json`);
  const built = root("out", `${name}.sol`, `${name}.json`);
  if (existsSync(built)) {
    const j = JSON.parse(readFileSync(built, "utf8"));
    return { abi: j.abi, bytecode: j.bytecode.object };
  }
  return JSON.parse(readFileSync(committed, "utf8"));
}

export const AUTH = () => artifact("MigrationAuthority");
export const VAULT = () => artifact("PayrollVault");
export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }] },
] as const;

export function wallet(chain: Chain, key: Hex) {
  return createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(chain.rpcUrls.default.http[0], { timeout: 120_000 }) });
}
export type Wallet = ReturnType<typeof wallet>;

// Aevum: legacy (type 0) transactions, gas price about 1 gwei. We always pass an explicit gas limit, so a
// call we expect to be refused is still sent and recorded on chain with its revert reason.
export const GAS_PRICE = parseGwei("1.1");

export type Step = {
  label: string;
  actor: string;
  hash: Hex;
  status: "success" | "reverted";
  block: string;
  time: number;
  gasUsed: string;
  events: { name: string; args: Record<string, unknown>; address: Hex }[];
  revert?: string;
  note?: string;
};

export function decodeLogs(receipt: TransactionReceipt, abis: Abi[]) {
  const out: Step["events"] = [];
  for (const log of receipt.logs) {
    for (const abi of abis) {
      try {
        const d = decodeEventLog({ abi, data: log.data, topics: log.topics });
        out.push({ name: d.eventName as string, args: jsonSafe(d.args) as Record<string, unknown>, address: log.address });
        break;
      } catch { /* not this abi */ }
    }
  }
  return out;
}

export function jsonSafe(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonSafe(x)]));
  return v;
}

export function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(jsonSafe(data), null, 2) + "\n");
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function blockTime(pub: PublicClient): Promise<number> {
  const b = await pub.getBlock({ blockTag: "latest" });
  return Number(b.timestamp);
}
