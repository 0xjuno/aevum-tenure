// Cross-check against QDay's own Go SDK test vector (pqc/mnemonic_test.go, TestGenerateFromMnemonicFIPS204Vector,
// commit 0a282ce): the public 24-word test mnemonic must give the same ML-DSA-65 key pair here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { keyFromMnemonic, wordCountOk } from "../scripts/lib/mldsa.ts";

const MNEMONIC_24 = Array(23).fill("abandon").join(" ") + " art";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

test("same ML-DSA-65 key as qday-pqc-sdk for the SDK's published vector", () => {
  const { publicKey, secretKey } = keyFromMnemonic(MNEMONIC_24, "");
  assert.equal(publicKey.length, 1952);
  assert.equal(sha256(publicKey), "cd6dc13965e07fb0d7c176ad62d662fee3394df1536a1e39f00b947cd6e1bba8");
  assert.equal(sha256(secretKey), "dc24f4fe338a8af8301582f6d2e37dc1fda08241e6640db8d29200345fc7e188");
  assert.equal(Buffer.from(publicKey.subarray(0, 32)).toString("hex"), "80dfd50b9c923fb686cfac8c0fa5eb8878482e551459b5ef2e353b1772b9ec7c");
});

test("passphrase changes the key, 12 words are refused for ML-DSA-65", () => {
  const a = keyFromMnemonic(MNEMONIC_24, "");
  const b = keyFromMnemonic(MNEMONIC_24, "pass");
  assert.notDeepEqual(a.publicKey, b.publicKey);
  const twelve = Array(11).fill("abandon").join(" ") + " about";
  assert.equal(wordCountOk(twelve), false);
  assert.throws(() => keyFromMnemonic(twelve));
});
