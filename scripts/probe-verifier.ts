// Fork probe: deploy the eth-act ML-DSA-65 v3 verifier with our salt, compare its bytes with the
// upstream file and with the salt-0 copy already on Aevum, then verify @noble/post-quantum signatures
// and measure gas. Run against a local anvil fork only (anvil's public test key).
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { concat, createWalletClient, http, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumFork, CREATE2_DEPLOYER, publicClient } from "./lib/chain.ts";
import { anvilKey } from "./lib/keys.ts";
import { predictVerifier, TENURE_SALT, verifierInitCode, verifierRuntime } from "./lib/verifier.ts";

const SALT0_COPY = "0x3066c6fff86d50FcEC743A6CD9f363e710919919";

const pub = publicClient(aevumFork);
const wallet = createWalletClient({ account: privateKeyToAccount(anvilKey(0)), chain: aevumFork, transport: http(aevumFork.rpcUrls.default.http[0]) });

const zeroSalt = ("0x" + "00".repeat(32)) as Hex;
const predictedSalt0 = predictVerifier(CREATE2_DEPLOYER, zeroSalt);
console.log("salt-0 address with our 10-byte constructor:", predictedSalt0, predictedSalt0.toLowerCase() === SALT0_COPY.toLowerCase() ? "(same as existing 0x3066 copy)" : "(differs from 0x3066)");

const target = predictVerifier(CREATE2_DEPLOYER);
let code = await pub.getCode({ address: target });
if (!code || code === "0x") {
  const hash = await wallet.sendTransaction({ to: CREATE2_DEPLOYER, data: concat([TENURE_SALT, verifierInitCode()]), gas: 8_000_000n, type: "legacy" });
  const rcpt = await pub.waitForTransactionReceipt({ hash });
  console.log("deploy status", rcpt.status, "gas", rcpt.gasUsed.toString());
  code = await pub.getCode({ address: target });
}
const upstream = verifierRuntime().toLowerCase();
const onchainCopy = (await pub.getCode({ address: SALT0_COPY }))?.toLowerCase();
console.log("our verifier", target);
console.log("bytes", (code!.length - 2) / 2, "keccak", keccak256(code!));
console.log("equals upstream v3 file:", code!.toLowerCase() === upstream);
console.log("equals Aevum 0x3066 copy:", code!.toLowerCase() === onchainCopy);

const seed = new Uint8Array(32).fill(7);
const { publicKey, secretKey } = ml_dsa65.keygen(seed);
const msg = keccak256(toHex("tenure probe"), "bytes");
const sig = ml_dsa65.sign(msg, secretKey);
console.log("pk", publicKey.length, "sig", sig.length, "noble verify", ml_dsa65.verify(sig, msg, publicKey));

async function call(data: Hex) {
  const r = await pub.call({ to: target, data });
  const g = await pub.estimateGas({ to: target, data });
  return { ret: r.data, gas: g };
}
const good = await call(concat([toHex(publicKey), toHex(sig), toHex(msg)]));
console.log("valid sig  -> ret", good.ret, "estimateGas", good.gas.toString());
const badSig = sig.slice(); badSig[100] ^= 1;
const bad = await call(concat([toHex(publicKey), toHex(badSig), toHex(msg)]));
console.log("flipped sig -> ret", bad.ret, "estimateGas", bad.gas.toString());
const otherMsg = keccak256(toHex("tenure probe 2"), "bytes");
const wrong = await call(concat([toHex(publicKey), toHex(sig), toHex(otherMsg)]));
console.log("other msg  -> ret", wrong.ret);
const withCtx = ml_dsa65.sign(msg, secretKey, { context: new Uint8Array([1, 2, 3]) });
const ctx = await call(concat([toHex(publicKey), toHex(withCtx), toHex(msg)]));
console.log("sig with non-empty context -> ret", ctx.ret, "(expected 0, verifier uses empty context)");
