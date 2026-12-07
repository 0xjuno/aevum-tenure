import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { keccak256, toHex, type Hex } from "viem";

// ML-DSA-65 key derivation compatible with QDay's Go SDK (github.com/qday-io/qday-pqc-sdk, pqc/mnemonic.go
// at commit 0a282ce): BIP-39 seed -> SHAKE256("qday-pqc-sdk/v2/" || "ML-DSA-65" || 0x00 || seed)[0:32] = xi,
// then FIPS 204 ML-DSA.KeyGen_internal(xi). The SDK requires at least 18 words (192 bits) for ML-DSA-65.
const DOMAIN = "qday-pqc-sdk/v2/";
const ALG = "ML-DSA-65";
const enc = new TextEncoder();

export function bip39Seed(mnemonic: string, passphrase = ""): Uint8Array {
  const m = mnemonic.normalize("NFKD").trim().split(/\s+/).join(" ");
  return pbkdf2(sha512, enc.encode(m), enc.encode("mnemonic" + passphrase.normalize("NFKD")), { c: 2048, dkLen: 64 });
}

export function wordCountOk(mnemonic: string): boolean {
  const n = mnemonic.trim().split(/\s+/).length;
  return n >= 18 && n % 3 === 0 && n <= 24;
}

export function xiFromMnemonic(mnemonic: string, passphrase = ""): Uint8Array {
  if (!wordCountOk(mnemonic)) throw new Error("ML-DSA-65 needs an 18 to 24 word mnemonic (QDay SDK rule)");
  const seed = bip39Seed(mnemonic, passphrase);
  const input = new Uint8Array([...enc.encode(DOMAIN), ...enc.encode(ALG), 0, ...seed]);
  return shake256(input, { dkLen: 32 });
}

export type PqKey = { publicKey: Uint8Array; secretKey: Uint8Array };

export function keyFromMnemonic(mnemonic: string, passphrase = ""): PqKey {
  return ml_dsa65.keygen(xiFromMnemonic(mnemonic, passphrase));
}

export function keyFromSeed(xi: Uint8Array): PqKey {
  if (xi.length !== 32) throw new Error("seed must be 32 bytes");
  return ml_dsa65.keygen(xi);
}

// Pure ML-DSA-65 with the empty context string, which is what the on-chain verifier checks.
export function signDigest(digest: Hex, secretKey: Uint8Array): Hex {
  const msg = Uint8Array.from(Buffer.from(digest.slice(2), "hex"));
  return toHex(ml_dsa65.sign(msg, secretKey));
}

export function verifyDigest(digest: Hex, sig: Hex, publicKey: Uint8Array): boolean {
  const msg = Uint8Array.from(Buffer.from(digest.slice(2), "hex"));
  return ml_dsa65.verify(Uint8Array.from(Buffer.from(sig.slice(2), "hex")), msg, publicKey);
}

export const pkHash = (publicKey: Uint8Array): Hex => keccak256(toHex(publicKey));
