import {
  decodeErrorResult, encodeAbiParameters, encodeFunctionData, keccak256, toHex,
  type Abi, type Chain, type Hex, type PublicClient,
} from "viem";
import { AUTH, ERC20_ABI, GAS_PRICE, VAULT, decodeLogs, wallet, type Step, type Wallet } from "./contracts.ts";
import { privateKeyToAccount } from "viem/accounts";
import { signDigest, type PqKey } from "./mldsa.ts";

export const Kind = { ADD_SCHEDULE: 0, CHANGE_PAYEE: 1, CHANGE_SCHEDULE: 2, CLAWBACK: 3, SET_TREASURY: 4, ISSUE_SESSION: 5, REVOKE_SESSION: 6, PAUSE: 7, UNPAUSE: 8, CANCEL_QUEUED: 9 } as const;
export type KindT = (typeof Kind)[keyof typeof Kind];
export type Action = { kind: KindT; id: bigint; a: Hex; b: bigint; c: bigint; d: number };
export const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
export const action = (kind: KindT, o: Partial<Omit<Action, "kind">> = {}): Action =>
  ({ kind, id: o.id ?? 0n, a: o.a ?? ZERO, b: o.b ?? 0n, c: o.c ?? 0n, d: o.d ?? 0 });

export const MODE = ["LEGACY_OPEN", "LEGACY_GUARDED", "HYBRID", "FROZEN"] as const;

// Gas limits. Hybrid steps run the ML-DSA-65 verifier (about 3.8M gas).
export const GAS = { small: 400_000n, pay: 600_000n, hybrid: 6_000_000n, rotate: 10_000_000n };

export class Runner {
  steps: Step[] = [];
  wallets = new Map<string, Wallet>();
  pub: PublicClient;
  chain: Chain;
  keys: Record<string, Hex>;
  extraAbis: Abi[];
  constructor(pub: PublicClient, chain: Chain, keys: Record<string, Hex>, extraAbis: Abi[] = []) {
    this.pub = pub; this.chain = chain; this.keys = keys; this.extraAbis = extraAbis;
  }

  w(actor: string): Wallet {
    let x = this.wallets.get(actor);
    if (!x) { x = wallet(this.chain, this.keys[actor]); this.wallets.set(actor, x); }
    return x;
  }

  // Send one transaction from `actor` and record it. A refused call is still mined (explicit gas), and its
  // revert reason is recovered by replaying the call one block earlier.
  async send(label: string, actor: string, to: Hex, abi: Abi, functionName: string, args: unknown[], gas: bigint, note?: string): Promise<Step> {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    const w = this.w(actor);
    const hash = await w.sendTransaction({ to, data, gas, gasPrice: GAS_PRICE, type: "legacy", chain: this.chain } as never);
    const r = await this.pub.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 1_000 });
    const blk = await this.pub.getBlock({ blockNumber: r.blockNumber });
    const step: Step = {
      label, actor, hash, status: r.status, block: r.blockNumber.toString(), time: Number(blk.timestamp),
      gasUsed: r.gasUsed.toString(), events: decodeLogs(r, [AUTH().abi, VAULT().abi, ERC20_ABI as unknown as Abi, ...this.extraAbis]),
    };
    if (note) step.note = note;
    if (r.status === "reverted") step.revert = await this.revertReason(w.account.address, to, data, r.blockNumber, [abi, AUTH().abi, VAULT().abi]);
    this.steps.push(step);
    const ev = step.events.map((e) => e.name).join(",");
    console.log(`${step.status === "success" ? "ok " : "REV"} ${label} | ${hash} | gas ${step.gasUsed}${step.revert ? " | " + step.revert : ""}${ev ? " | " + ev : ""}`);
    return step;
  }

  async revertReason(from: Hex, to: Hex, data: Hex, block: bigint, abis: Abi[]): Promise<string> {
    try {
      await this.pub.call({ account: from, to, data, blockNumber: block - 1n, gas: 10_000_000n });
      return "unknown (call succeeds one block earlier)";
    } catch (e: unknown) {
      const raw = findRevertData(e);
      if (raw) for (const abi of abis) {
        try {
          const d = decodeErrorResult({ abi, data: raw });
          return `${d.errorName}(${(d.args ?? []).map(String).join(",")})`;
        } catch { /* try next */ }
      }
      return raw ?? String((e as Error).message ?? e).slice(0, 120);
    }
  }
}

function findRevertData(e: unknown): Hex | undefined {
  let cur: any = e;
  for (let i = 0; i < 8 && cur; i++) {
    const d = cur.data ?? cur.cause?.data;
    if (typeof d === "string" && d.startsWith("0x") && d.length >= 10) return d as Hex;
    if (d && typeof d.data === "string") return d.data as Hex;
    cur = cur.cause;
  }
  return undefined;
}

// Read helpers.
export async function read<T>(pub: PublicClient, address: Hex, abi: Abi, functionName: string, args: unknown[] = []): Promise<T> {
  return (await pub.readContract({ address, abi, functionName, args } as never)) as T;
}

// Builds the Hybrid bundle for an action: ML-DSA-65 signature, deadline, and (if ecdsaKey is given, for a relayed
// submission) the account's EIP-191 ECDSA signature over the same digest.
export async function hybridSig(pub: PublicClient, auth: Hex, account: Hex, consumer: Hex, actionHash: Hex, key: PqKey, ecdsaKey?: Hex, ttl = 600) {
  const nonce = await read<bigint>(pub, auth, AUTH().abi, "nonceOf", [account]);
  const deadline = BigInt((await pub.getBlock({ blockTag: "latest" })).timestamp) + BigInt(ttl);
  const digest = await read<Hex>(pub, auth, AUTH().abi, "hybridDigest", [account, consumer, actionHash, nonce, deadline]);
  const ecdsaSig = ecdsaKey ? await privateKeyToAccount(ecdsaKey).signMessage({ message: { raw: digest } }) : ("0x" as Hex);
  const sig = signDigest(digest, key.secretKey);
  return { pk: toHex(key.publicKey), sig, digest, nonce, deadline, hybrid: { publicKey: toHex(key.publicKey), sig, deadline, ecdsaSig } };
}

export async function vaultActionHash(pub: PublicClient, vault: Hex, a: Action): Promise<Hex> {
  return read<Hex>(pub, vault, VAULT().abi, "actionHash", [a]);
}

// Same action hashes the authority computes for its own hybrid-signed calls.
export const rotateActionHash = (newPkHash: Hex) =>
  keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes32" }], ["rotatePQCCredential", newPkHash]));
export const revokeActionHash = (nextCommitment: Hex) =>
  keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes32" }], ["revokePQCCredential", nextCommitment]));
