import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { english, generateMnemonic, generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { toHex, type Hex } from "viem";
import { keyFromMnemonic, pkHash, type PqKey } from "./mldsa.ts";

// Keys live outside the repository (TENURE_KEYS, default D:\aevum-tenure-keys). Nothing here prints a secret.
// On the local fork we use anvil's public test accounts instead, so no file is needed there.
export const KEYS_DIR = process.env.TENURE_KEYS ?? "D:\\aevum-tenure-keys";

export type Roles = {
  funder: Hex;      // receives the faucet, deploys, pays gas top-ups
  employer: Hex;    // the employer's existing ECDSA admin key (the one being migrated)
  agent: Hex;       // payroll agent session key
  payees: Hex[];    // three contractors (receive only)
  treasury: Hex;    // where clawed-back funds go
  pqEmployer: string; // 18-word ML-DSA-65 mnemonic for the employer's new credential
  pqStandIn: string;  // 18-word mnemonic for the stand-in that also holds the old ECDSA key
  pqRotate: string;   // 18-word mnemonic for a later rotation
};

// anvil's default accounts, derived from its public test mnemonic (local fork only).
const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";
export function anvilKey(i: number): Hex {
  return toHex(mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: i }).getHdKey().privateKey!);
}
const ANVIL_KEYS: Hex[] = [0, 1, 2, 3, 4, 5, 6].map(anvilKey);
// Public BIP-39 test phrases, fork only.
const FORK_PQ = [
  Array(17).fill("abandon").join(" ") + " agent",
  Array(17).fill("zoo").join(" ") + " when",
  "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal will",
];

function forkRoles(): Roles {
  return {
    funder: ANVIL_KEYS[0], employer: ANVIL_KEYS[1], agent: ANVIL_KEYS[2],
    payees: [ANVIL_KEYS[3], ANVIL_KEYS[4], ANVIL_KEYS[5]], treasury: ANVIL_KEYS[6],
    pqEmployer: FORK_PQ[0], pqStandIn: FORK_PQ[1], pqRotate: FORK_PQ[2],
  };
}

export function rolesFile(network: string) { return join(KEYS_DIR, `${network}.json`); }

export function loadRoles(network: string): Roles {
  if (network === "fork") return forkRoles();
  const f = rolesFile(network);
  if (!existsSync(f)) throw new Error(`no key file for ${network}; run: node scripts/keys.ts init ${network}`);
  return JSON.parse(readFileSync(f, "utf8"));
}

export function initRoles(network: string): boolean {
  const f = rolesFile(network);
  if (existsSync(f)) return false;
  mkdirSync(dirname(f), { recursive: true });
  const roles: Roles = {
    funder: generatePrivateKey(), employer: generatePrivateKey(), agent: generatePrivateKey(),
    payees: [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()], treasury: generatePrivateKey(),
    pqEmployer: generateMnemonic(english, 192), pqStandIn: generateMnemonic(english, 192), pqRotate: generateMnemonic(english, 192),
  };
  writeFileSync(f, JSON.stringify(roles, null, 2), { flag: "wx" });
  return true;
}

export const addr = (k: Hex) => privateKeyToAccount(k).address;

const pqCache = new Map<string, PqKey>();
export function pq(mnemonic: string): PqKey {
  let k = pqCache.get(mnemonic);
  if (!k) { k = keyFromMnemonic(mnemonic); pqCache.set(mnemonic, k); }
  return k;
}

export function publicView(r: Roles) {
  return {
    funder: addr(r.funder), employer: addr(r.employer), agent: addr(r.agent),
    payees: r.payees.map(addr), treasury: addr(r.treasury),
    pqEmployerPkHash: pkHash(pq(r.pqEmployer).publicKey),
    pqStandInPkHash: pkHash(pq(r.pqStandIn).publicKey),
    pqRotatePkHash: pkHash(pq(r.pqRotate).publicKey),
  };
}

export const pkHex = (k: PqKey) => toHex(k.publicKey);
