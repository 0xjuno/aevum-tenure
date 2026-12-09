// node scripts/deploy.ts fork|testnet
// Deploys (or reuses) the ML-DSA-65 verifier at our CREATE2 salt, then MigrationAuthority and two payroll
// vaults: A (the employer that migrates in the demo) and B (another employer with no commit, shown as a
// risk row in the migration list). Funds the vaults with tUSD8 and the actors with gas.
// Writes deployments/<chainId>.json (testnet) or deployments/fork.local.json (fork).
import { concat, encodeAbiParameters, keccak256, numberToHex, parseEther, type Hex } from "viem";
import { CREATE2_DEPLOYER, TUSD8, pickChain, publicClient } from "./lib/chain.ts";
import { AUTH, ERC20_ABI, GAS_PRICE, VAULT, blockTime, root, wallet, writeJson } from "./lib/contracts.ts";
import { addr, loadRoles } from "./lib/keys.ts";
import { TENURE_SALT, predictVerifier, verifierInitCode, verifierRuntime } from "./lib/verifier.ts";
import { DEMO, PAYEE_B, PAY_A, PAY_B } from "./lib/config.ts";

const network = process.argv[2] ?? "fork";
const chain = pickChain(network);
const pub = publicClient(chain);
const roles = loadRoles(network);

const funder = wallet(chain, roles.funder);
const tx = { gasPrice: GAS_PRICE, type: "legacy" as const, chain };

async function waitOk(hash: Hex, what: string) {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 1_000 });
  if (r.status !== "success") throw new Error(`${what} failed: ${hash}`);
  console.log(`ok ${what} | ${hash} | gas ${r.gasUsed}`);
  return r;
}

async function forkDealTusd8(to: Hex, amount: bigint) {
  // Find the balance mapping slot of the tUSD8 proxy by trying slots 0..20 on the fork.
  for (let slot = 0n; slot <= 20n; slot++) {
    const key = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [to, slot]));
    const before = await pub.getStorageAt({ address: TUSD8, slot: key });
    await pub.request({ method: "anvil_setStorageAt" as never, params: [TUSD8, key, numberToHex(amount, { size: 32 })] as never });
    const bal = (await pub.readContract({ address: TUSD8, abi: ERC20_ABI, functionName: "balanceOf", args: [to] })) as bigint;
    if (bal === amount) return;
    await pub.request({ method: "anvil_setStorageAt" as never, params: [TUSD8, key, before ?? numberToHex(0n, { size: 32 })] as never });
  }
  throw new Error("tUSD8 balance slot not found");
}

async function main() {
  const chainId = await pub.getChainId();
  console.log(`network ${network}, chain ${chainId}, funder ${addr(roles.funder)}`);

  // 1. Verifier (eth-act ml-dsa-fv v3, unmodified) at our salt.
  const verifier = predictVerifier(CREATE2_DEPLOYER);
  let code = await pub.getCode({ address: verifier });
  let verifierTx: Hex | undefined;
  if (!code || code === "0x") {
    verifierTx = await funder.sendTransaction({ to: CREATE2_DEPLOYER, data: concat([TENURE_SALT, verifierInitCode()]), gas: 6_000_000n, ...tx } as never);
    await waitOk(verifierTx, "verifier");
    code = await pub.getCode({ address: verifier });
  }
  const sameBytes = code!.toLowerCase() === verifierRuntime().toLowerCase();
  if (!sameBytes) throw new Error("verifier bytes differ from verifier/mldsa65_v3_runtime.hex");
  console.log(`verifier ${verifier} bytes ${(code!.length - 2) / 2} equals upstream v3: ${sameBytes}`);

  // 2. Authority.
  const authHash = await funder.deployContract({ abi: AUTH().abi, bytecode: AUTH().bytecode, args: [verifier, DEMO.timelock, DEMO.reveal], gas: 3_000_000n, ...tx } as never);
  const authR = await waitOk(authHash, "MigrationAuthority");
  const authority = authR.contractAddress!;

  // 3. Vaults. Period index 0 starts at deploy time.
  const now = BigInt(await blockTime(pub));
  const employer = addr(roles.employer);
  const treasury = addr(roles.treasury);
  const vaHash = await funder.deployContract({ abi: VAULT().abi, bytecode: VAULT().bytecode, args: [TUSD8, authority, employer, treasury, DEMO.period, now], gas: 4_000_000n, ...tx } as never);
  const vaultA = (await waitOk(vaHash, "PayrollVault A")).contractAddress!;
  const vbHash = await funder.deployContract({ abi: VAULT().abi, bytecode: VAULT().bytecode, args: [TUSD8, authority, addr(roles.funder), treasury, DEMO.period, now], gas: 4_000_000n, ...tx } as never);
  const vaultB = (await waitOk(vbHash, "PayrollVault B")).contractAddress!;

  // 4. Funding. The schedules run DEMO.months; the vaults are funded for as many of those months as the funder's
  // tUSD8 covers (the Aevum faucet gives 1 tUSD8 per address per day), at least 6, so the 4 months the demo pays
  // are always covered. The fork deals the full amount.
  const perMonthA = PAY_A.reduce((s, x) => s + x, 0n);
  const perMonthB = PAY_B.reduce((s, x) => s + x, 0n);
  // FORK_TUSD8=<base units> rehearses a smaller faucet balance (for example 1000000 for one faucet claim).
  if (network === "fork") await forkDealTusd8(addr(roles.funder), process.env.FORK_TUSD8 ? BigInt(process.env.FORK_TUSD8) : (perMonthA + perMonthB) * BigInt(DEMO.months));
  const have = (await pub.readContract({ address: TUSD8, abi: ERC20_ABI, functionName: "balanceOf", args: [addr(roles.funder)] })) as bigint;
  const fundedMonths = Number(have / (perMonthA + perMonthB)) > DEMO.months ? DEMO.months : Number(have / (perMonthA + perMonthB));
  if (fundedMonths < 6) throw new Error(`funder has ${have} tUSD8 base units, covers ${fundedMonths} months; needs at least 6 (${(perMonthA + perMonthB) * 6n})`);
  const needA = perMonthA * BigInt(fundedMonths);
  const needB = perMonthB * BigInt(fundedMonths);
  console.log(`funding ${fundedMonths} of ${DEMO.months} months: vault A ${needA}, vault B ${needB} tUSD8 base units`);
  const fundTx: Record<string, Hex> = {};
  fundTx.vaultA = await funder.writeContract({ address: TUSD8, abi: ERC20_ABI, functionName: "transfer", args: [vaultA, needA], gas: 200_000n, ...tx } as never);
  await waitOk(fundTx.vaultA, "fund vault A");
  fundTx.vaultB = await funder.writeContract({ address: TUSD8, abi: ERC20_ABI, functionName: "transfer", args: [vaultB, needB], gas: 200_000n, ...tx } as never);
  await waitOk(fundTx.vaultB, "fund vault B");
  if (network !== "fork") {
    for (const [who, amt] of [["employer", "0.3"], ["agent", "0.05"]] as const) {
      const to = addr(roles[who]);
      const bal = await pub.getBalance({ address: to });
      if (bal < parseEther(amt) / 2n) {
        fundTx[who] = await funder.sendTransaction({ to, value: parseEther(amt), gas: 21_000n, ...tx } as never);
        await waitOk(fundTx[who], `gas to ${who}`);
      }
    }
  }

  const out = {
    network, chainId, deployedAt: Number(now), time: DEMO,
    verifier: { address: verifier, deployTx: verifierTx ?? null, salt: TENURE_SALT, upstream: "eth-act/ml-dsa-fv MlDsaOpt/65/v3/opt.hex (blob f3d0f0d3)", bytes: (code!.length - 2) / 2 },
    authority: { address: authority, deployTx: authHash },
    vaults: {
      A: { address: vaultA, deployTx: vaHash, admin: employer, payees: roles.payees.map(addr), perMonth: PAY_A, months: DEMO.months, fundedMonths, funded: needA, fundTx: fundTx.vaultA },
      B: { address: vaultB, deployTx: vbHash, admin: addr(roles.funder), payees: [PAYEE_B], perMonth: PAY_B, months: DEMO.months, fundedMonths, funded: needB, fundTx: fundTx.vaultB },
    },
    tusd8: TUSD8, agent: addr(roles.agent), treasury, gasTx: fundTx,
  };
  const file = network === "fork" ? root("deployments", "fork.local.json") : root("deployments", `${chainId}.json`);
  writeJson(file, out);
  console.log(`wrote ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
