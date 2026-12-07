import { createPublicClient, defineChain, http, type Chain } from "viem";

// Aevum testnet values from the QDay starter kit (packages/aevum/src/chain.ts) and our own RPC reads.
// EVM is Shanghai, eth_getLogs covers at most 1,000 blocks, no WebSocket, legacy transactions are safest.
export const aevumTestnet = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  testnet: true,
});

// Local anvil fork of Aevum. Own chain id so fork signatures never replay on the real testnet.
export const aevumFork = defineChain({
  ...aevumTestnet,
  id: 440050,
  name: "Aevum fork (local)",
  rpcUrls: { default: { http: [process.env.FORK_RPC ?? "http://127.0.0.1:8661"] } },
  blockExplorers: undefined,
});

export const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483" as const;
export const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as const;
export const EXPLORER = "https://explorer-test.qday.info";
export const MAX_LOG_RANGE = 1000n;

export function pickChain(name: string | undefined): Chain {
  if (name === "testnet") return aevumTestnet;
  if (name === "fork" || name === undefined) return aevumFork;
  throw new Error(`unknown network ${name}, use fork or testnet`);
}

export function publicClient(chain: Chain) {
  return createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0], { timeout: 60_000 }) });
}

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
