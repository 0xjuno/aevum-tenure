// node scripts/demo.ts fork|testnet
// Runs the three demo steps on deployed contracts (scripts/deploy.ts) and writes results/<chain>-<time>.json.
// Time axis: 60 s = one month. On the fork, FAST=1 moves anvil's clock instead of waiting.
//   1. Setup: schedules and an agent session under the employer's ECDSA key; month 0 paid; the employer
//      commits to a new ML-DSA-65 credential.
//   2. Race: a stand-in holding a copy of the same ECDSA key commits its own credential, tries to register
//      it at once (time lock), queues a payee change (waits), tries again after its own time lock (the older
//      commit is still pending); the employer's registration (sent by a relayer, not the exposed EOA) wins,
//      turns the hybrid policy on in the same transaction and voids the stand-in's commit.
//   3. Hybrid: the employer updates a contractor's address with ECDSA + ML-DSA-65; the stand-in's ECDSA-only
//      payee change and pause are refused; its queued payee change dies.
//   Throughout, the agent pays every month on time and the vault balance moves only by those payments.
import { readFileSync } from "node:fs";
import { keccak256, toHex, type Abi, type Hex } from "viem";
import { TUSD8, pickChain, publicClient } from "./lib/chain.ts";
import { AUTH, ERC20_ABI, VAULT, blockTime, root, sleep, writeJson, type Step } from "./lib/contracts.ts";
import { addr, loadRoles, pq } from "./lib/keys.ts";
import { signDigest } from "./lib/mldsa.ts";
import { GAS, Kind, MODE, Runner, action, hybridSig, read, vaultActionHash } from "./lib/tenure.ts";
import { PAY_A, PAY_B, PAYEE_B, PAYEE_C_NEW } from "./lib/config.ts";
import { payDue } from "./agent.ts";

const network = process.argv[2] ?? "fork";
const chain = pickChain(network);
const pub = publicClient(chain);
const roles = loadRoles(network);
const FAST = network === "fork" && process.env.FAST === "1";

async function main() {
  const chainId = await pub.getChainId();
  const dep = JSON.parse(readFileSync(root("deployments", network === "fork" ? "fork.local.json" : `${chainId}.json`), "utf8"));
  const auth: Hex = dep.authority.address;
  const vA: Hex = dep.vaults.A.address;
  const vB: Hex = dep.vaults.B.address;
  const employer = addr(roles.employer);
  const period = BigInt(dep.time.period);
  const anchor = BigInt(dep.deployedAt);
  // The stand-in signs with the very same ECDSA key as the employer: after Q-Day both hold it.
  const run = new Runner(pub, chain, { employer: roles.employer, standin: roles.employer, agent: roles.agent, ownerB: roles.funder, relayer: roles.funder });
  const A = VAULT().abi as Abi;
  const U = AUTH().abi as Abi;
  const scene = (n: number, from: number) => run.steps.slice(from).forEach((s) => ((s as Step & { scene?: number }).scene = n));

  async function waitUntil(t: bigint) {
    if (FAST) {
      const now = BigInt(await blockTime(pub));
      if (t > now) {
        await pub.request({ method: "evm_increaseTime" as never, params: [Number(t - now)] as never });
        await pub.request({ method: "evm_mine" as never, params: [] as never });
      }
      return;
    }
    for (;;) {
      const now = BigInt(await blockTime(pub));
      if (now >= t) return;
      await sleep(Math.min(5_000, Number(t - now) * 1000));
    }
  }
  const balA = async () => (await pub.readContract({ address: TUSD8, abi: ERC20_ABI, functionName: "balanceOf", args: [vA] })) as bigint;
  const startBal = await balA();

  // Step 1: setup under ECDSA (LEGACY_OPEN).
  let from = run.steps.length;
  const now0 = BigInt(await blockTime(pub));
  const S = anchor + ((now0 + 25n - anchor + period - 1n) / period) * period; // next month boundary, 25 s margin
  const months = Number(dep.vaults.A.months);
  const expires = S + BigInt(months + 1) * period;
  for (let i = 0; i < 3; i++) {
    await run.send(`schedule ${i} added (ECDSA)`, "employer", vA, A, "act",
      [action(Kind.ADD_SCHEDULE, { a: addr(roles.payees[i]), b: PAY_A[i], c: S, d: months })], GAS.small);
  }
  await run.send("agent session issued (ECDSA)", "employer", vA, A, "act",
    [action(Kind.ISSUE_SESSION, { a: addr(roles.agent), b: PAY_A.reduce((s, x) => s + x, 0n), c: expires })], GAS.small);
  await run.send("vault B schedule added (ECDSA, no commit)", "ownerB", vB, A, "act",
    [action(Kind.ADD_SCHEDULE, { a: PAYEE_B, b: PAY_B[0], c: S, d: months })], GAS.small);
  await run.send("vault B agent session (ECDSA)", "ownerB", vB, A, "act",
    [action(Kind.ISSUE_SESSION, { a: addr(roles.agent), b: PAY_B[0], c: expires })], GAS.small);
  await waitUntil(S + 2n);
  await payDue(run, vA, "agent pays month 0 (3 transfers)");
  await payDue(run, vB, "agent pays vault B month 0");
  const ek = pq(roles.pqEmployer);
  const eSalt = keccak256(toHex(`employer salt ${S}`));
  const ePkHash = keccak256(toHex(ek.publicKey));
  const eCommit = await read<Hex>(pub, auth, U, "commitmentFor", [employer, ePkHash, eSalt]);
  const commitE = await run.send("employer commits to ML-DSA-65 credential", "employer", auth, U, "commitPQCCredential", [eCommit], GAS.small);
  const tc = BigInt(commitE.time);
  scene(1, from);

  // Step 2: the race.
  from = run.steps.length;
  await waitUntil(tc + 5n);
  const sk = pq(roles.pqStandIn);
  const sSalt = keccak256(toHex(`stand-in salt ${S}`));
  const sPkHash = keccak256(toHex(sk.publicKey));
  const sCommit = await read<Hex>(pub, auth, U, "commitmentFor", [employer, sPkHash, sSalt]);
  const commitS = await run.send("stand-in (same ECDSA key) commits its own credential", "standin", auth, U, "commitPQCCredential", [sCommit], GAS.small);
  const ts = BigInt(commitS.time);
  const sIndex = 1n;
  const sEpoch = await read<bigint>(pub, auth, U, "epochOf", [employer]);
  const sPop = signDigest(await read<Hex>(pub, auth, U, "registrationDigest", [employer, sPkHash, sCommit, sEpoch]), sk.secretKey);
  await run.send("stand-in tries to register at once", "standin", auth, U, "registerPQCCredential", [employer, sIndex, toHex(sk.publicKey), sSalt, sPop], GAS.hybrid, "expected: TimelockActive");
  const steal = action(Kind.CHANGE_PAYEE, { id: 0n, a: addr(roles.funder) });
  const queued = await run.send("stand-in changes payee 0 with ECDSA alone", "standin", vA, A, "act", [steal], GAS.small, "expected: queued, not applied");
  const qEv = queued.events.find((e) => e.name === "ActionQueued");
  const queueId = BigInt((qEv?.args.queueId as string) ?? "0");
  await waitUntil(S + period + 2n);
  await payDue(run, vA, "agent pays month 1 (commit pending)");
  await payDue(run, vB, "agent pays vault B month 1");
  await waitUntil(ts + BigInt(dep.time.timelock) + 1n);
  await run.send("stand-in tries again after its own time lock", "standin", auth, U, "registerPQCCredential", [employer, sIndex, toHex(sk.publicKey), sSalt, sPop], GAS.hybrid, "expected: EarlierCommitPending(0)");
  const ePop = signDigest(await read<Hex>(pub, auth, U, "registrationDigest", [employer, ePkHash, eCommit, sEpoch]), ek.secretKey);
  await run.send("employer's registration, sent by a relayer (earliest commit, ML-DSA-65 proof; hybrid on)", "relayer", auth, U, "registerPQCCredential", [employer, 0n, toHex(ek.publicKey), eSalt, ePop], GAS.hybrid);
  scene(2, from);

  // Step 3: hybrid in force, payroll keeps going.
  from = run.steps.length;
  const newAddr = PAYEE_C_NEW;
  const update = action(Kind.CHANGE_PAYEE, { id: 2n, a: newAddr });
  // Both halves are signed offline by the employer and submitted by a relayer: the exposed EOA sends nothing.
  const hs = await hybridSig(pub, auth, employer, vA, await vaultActionHash(pub, vA, update), ek, roles.employer);
  await run.send("employer moves contractor 3 to a new address (ECDSA + ML-DSA-65, relayed)", "relayer", vA, A, "actHybrid", [update, hs.hybrid], GAS.hybrid);
  await run.send("stand-in changes payee 0 with ECDSA alone again", "standin", vA, A, "act", [steal], GAS.small, "expected: HybridRequired");
  await run.send("stand-in tries to pause payroll with ECDSA alone", "standin", vA, A, "act", [action(Kind.PAUSE)], GAS.small, "expected: HybridRequired");
  await waitUntil(S + 2n * period + 2n);
  await payDue(run, vA, "agent pays month 2 (hybrid on)");
  await payDue(run, vB, "agent pays vault B month 2");
  const q = await read<{ eta: bigint }>(pub, vA, A, "queuedAt", [queueId]);
  await waitUntil(q.eta + 1n);
  await run.send("stand-in executes its queued payee change", "standin", vA, A, "executeQueued", [queueId, steal], GAS.small, "expected: QueuedVoided");
  await waitUntil(S + 3n * period + 2n);
  await payDue(run, vA, "agent pays month 3");
  await payDue(run, vB, "agent pays vault B month 3");
  scene(3, from);

  // Stable keys for the dashboard (labels are for people, keys for code).
  const KEYS: [RegExp, string][] = [
    [/^schedule (\d) added/, "schedule$1"], [/^agent session issued/, "session"], [/^vault B schedule/, "scheduleB"],
    [/^vault B agent session/, "sessionB"], [/^agent pays month (\d)/, "pay$1"], [/^agent pays vault B month (\d)/, "payB$1"],
    [/^employer commits/, "commitE"], [/^stand-in \(same ECDSA key\) commits/, "commitS"], [/^stand-in tries to register at once/, "regNow"],
    [/^stand-in changes payee 0 with ECDSA alone$/, "queue"], [/^stand-in tries again/, "regLater"], [/^employer's registration/, "regE"],
    [/^employer moves contractor 3/, "hybridAct"], [/^stand-in changes payee 0 with ECDSA alone again/, "ecdsaAgain"],
    [/^stand-in tries to pause/, "pauseRefused"],
    [/^stand-in executes its queued/, "execQ"],
  ];
  for (const st of run.steps) {
    for (const [re, k] of KEYS) {
      const m = st.label.match(re);
      if (m) { (st as Step & { key?: string }).key = k.replace("$1", m[1] ?? ""); break; }
    }
  }

  // Checks written into the result file.
  const endBal = await balA();
  const paidA = run.steps.filter((s) => s.actor === "agent").flatMap((s) => s.events).filter((e) => e.name === "Paid" && (e.address as string).toLowerCase() === vA.toLowerCase());
  const paidSum = paidA.reduce((s, e) => s + BigInt(e.args.amount as string), 0n);
  const migrationSteps = run.steps.filter((s) => s.actor !== "agent");
  const tusdMovesInMigration = migrationSteps.flatMap((s) => s.events).filter((e) => e.name === "Transfer").length;
  const payee0 = (await read<{ payee: Hex }>(pub, vA, A, "scheduleAt", [0n])).payee;
  const mode = MODE[Number(await read<number>(pub, auth, U, "modeOf", [employer]))];
  const checks = {
    vaultA: { startBalance: startBal, endBalance: endBal, paidByAgent: paidSum, balanceMovedOnlyByPay: startBal - endBal === paidSum },
    paymentsA: paidA.length, monthsPaidA: paidA.length / 3,
    tusd8TransfersInMigrationTxs: tusdMovesInMigration,
    payee0Unchanged: payee0.toLowerCase() === addr(roles.payees[0]).toLowerCase(),
    credential: { employerPkHash: ePkHash, standInPkHash: sPkHash },
    finalMode: mode,
    refusedAsExpected: run.steps.filter((s) => s.note?.startsWith("expected")).map((s) => ({ label: s.label, status: s.status, revert: s.revert ?? null, events: s.events.map((e) => e.name) })),
  };
  console.log(JSON.stringify(checks, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = root("results", `${network === "fork" ? "fork-" : ""}${chainId}-${stamp}.json`);
  writeJson(file, { network, chainId, deployment: dep, timeline: { scheduleStart: S, period, employerCommitAt: tc, standInCommitAt: ts }, steps: run.steps, checks });
  console.log(`wrote ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
