// Payroll agent. Holds only a session key: it can pay due months of existing schedules to their payees,
// up to the session cap per period, until the session expires. It cannot add payees or move money anywhere
// else (the vault enforces this).
//   node scripts/agent.ts fork|testnet          run until every schedule is paid
//   node scripts/agent.ts fork|testnet --once   pay what is due now and exit
import { readFileSync } from "node:fs";
import type { Hex, PublicClient } from "viem";
import { pickChain, publicClient } from "./lib/chain.ts";
import { VAULT, blockTime, root, sleep } from "./lib/contracts.ts";
import { loadRoles } from "./lib/keys.ts";
import { GAS, Runner, read } from "./lib/tenure.ts";

type Sched = { payee: Hex; amountPerPeriod: bigint; start: bigint; periods: number; paid: number };

export async function dueIds(pub: PublicClient, vault: Hex): Promise<{ ids: bigint[]; left: number }> {
  const n = await read<bigint>(pub, vault, VAULT().abi, "scheduleCount");
  const period = await read<bigint>(pub, vault, VAULT().abi, "period");
  const now = BigInt(await blockTime(pub));
  const ids: bigint[] = [];
  let left = 0;
  for (let i = 0n; i < n; i++) {
    const s = await read<Sched>(pub, vault, VAULT().abi, "scheduleAt", [i]);
    left += s.periods - s.paid;
    if (s.paid < s.periods && now >= s.start + BigInt(s.paid) * period) ids.push(i);
  }
  return { ids, left };
}

export async function payDue(run: Runner, vault: Hex, label: string): Promise<boolean> {
  const { ids } = await dueIds(run.pub, vault);
  if (ids.length === 0) return false;
  await run.send(label, "agent", vault, VAULT().abi, "pay", [ids], GAS.pay);
  return true;
}

async function main() {
  const network = process.argv[2] ?? "fork";
  const once = process.argv.includes("--once");
  const chain = pickChain(network);
  const pub = publicClient(chain);
  const roles = loadRoles(network);
  const dep = JSON.parse(readFileSync(root("deployments", network === "fork" ? "fork.local.json" : `${await pub.getChainId()}.json`), "utf8"));
  const run = new Runner(pub, chain, { agent: roles.agent });
  const vaults: Hex[] = [dep.vaults.A.address, dep.vaults.B.address];
  for (;;) {
    let left = 0;
    for (const v of vaults) {
      await payDue(run, v, `agent pays ${v.slice(0, 8)}`);
      left += (await dueIds(pub, v)).left;
    }
    if (once || left === 0) break;
    await sleep(5_000);
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) main().catch((e) => { console.error(e); process.exit(1); });
