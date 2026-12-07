// Migration list: which payroll admin keys are exposed and what each one still controls.
// Reads the chain only (vaults from the deployment file plus any vault addresses given on the command line).
//   node scripts/exposure.ts fork|testnet [vault ...]
// An EVM account's public key is visible from its first signed transaction, so any admin with nonce > 0 is
// exposed; the evidence is that first transaction (Blockscout API on the testnet).
import { readFileSync } from "node:fs";
import type { Hex, PublicClient } from "viem";
import { EXPLORER, TUSD8, pickChain, publicClient } from "./lib/chain.ts";
import { AUTH, ERC20_ABI, VAULT, blockTime, root, writeJson } from "./lib/contracts.ts";
import { MODE, read } from "./lib/tenure.ts";

type Sched = { payee: Hex; amountPerPeriod: bigint; start: bigint; periods: number; paid: number };

const NEED: Record<string, string> = {
  LEGACY_OPEN: "ECDSA alone, applies at once",
  LEGACY_GUARDED: "ECDSA alone is queued and dies at registration",
  HYBRID: "ECDSA + ML-DSA-65 (hybrid)",
  FROZEN: "refused until the next commit registers",
};

async function firstTx(address: Hex, network: string): Promise<string | null> {
  if (network !== "testnet") return null;
  try {
    const r = await fetch(`${EXPLORER}/api/v2/addresses/${address}/transactions?filter=from`);
    if (!r.ok) return null;
    const j = (await r.json()) as { items?: { hash: string }[]; next_page_params?: unknown };
    const items = j.items ?? [];
    return items.length ? items[items.length - 1].hash : null;
  } catch { return null; }
}

export async function migrationList(pub: PublicClient, network: string, auth: Hex, vaults: Hex[]) {
  const now = BigInt(await blockTime(pub));
  const rows = [];
  for (const v of vaults) {
    const admin = await read<Hex>(pub, v, VAULT().abi, "admin");
    const period = await read<bigint>(pub, v, VAULT().abi, "period");
    const n = await read<bigint>(pub, v, VAULT().abi, "scheduleCount");
    let end = 0n, monthsLeft = 0, owed = 0n;
    for (let i = 0n; i < n; i++) {
      const s = await read<Sched>(pub, v, VAULT().abi, "scheduleAt", [i]);
      const e = s.start + BigInt(s.periods) * period;
      if (e > end) end = e;
      monthsLeft = Math.max(monthsLeft, s.periods - s.paid);
      owed += BigInt(s.periods - s.paid) * s.amountPerPeriod;
    }
    const held = (await pub.readContract({ address: TUSD8, abi: ERC20_ABI, functionName: "balanceOf", args: [v] })) as bigint;
    const nonce = await pub.getTransactionCount({ address: admin });
    const mode = MODE[Number(await read<number>(pub, auth, AUTH().abi, "modeOf", [admin]))];
    const commits = await read<bigint>(pub, auth, AUTH().abi, "commitCount", [admin]);
    const live = await read<bigint>(pub, auth, AUTH().abi, "liveCommitIndex", [admin]);
    const acct = await read<{ credential: Hex; registeredAt: bigint }>(pub, auth, AUTH().abi, "accountOf", [admin]);
    const exposed = nonce > 0;
    const pending = Number(await read<bigint>(pub, v, VAULT().abi, "pendingQueued"));
    const paused = await read<boolean>(pub, v, VAULT().abi, "paused");
    const liveIdx = live === 2n ** 256n - 1n ? null : Number(live);
    let commitDeadline: number | null = null;
    if (liveIdx !== null) {
      const c = await read<{ at: bigint }>(pub, auth, AUTH().abi, "commitAt", [admin, BigInt(liveIdx)]);
      const tl = await read<bigint>(pub, auth, AUTH().abi, "timelock");
      const rw = await read<bigint>(pub, auth, AUTH().abi, "revealWindow");
      commitDeadline = Number(c.at + tl + rw);
    }
    let risk: string | null = null;
    if (mode === "LEGACY_OPEN" && exposed && owed > 0n) risk = "exposed key, no commit: commit before Q-Day";
    else if (mode === "LEGACY_GUARDED" && pending > 0) risk = `${pending} ECDSA-only route change(s) queued: register before the commit expires and they die`;
    else if (mode === "LEGACY_GUARDED") risk = "register before the commit expires";
    else if (mode === "FROZEN") risk = "frozen: register the next commit";
    if (paused) risk = (risk ? risk + "; " : "") + (mode === "HYBRID" ? "paused: unpause with both signatures (relayable)" : "paused");
    rows.push({
      vault: v, admin, publicKeyExposed: exposed, adminNonce: nonce, exposureEvidenceTx: exposed ? await firstTx(admin, network) : null,
      tusd8Held: held, stillOwed: owed, monthsLeft, scheduleEnds: Number(end), secondsToEnd: end > now ? Number(end - now) : 0,
      commits: Number(commits), liveCommit: liveIdx, commitDeadline, pendingQueuedChanges: pending,
      credentialRegistered: acct.credential !== "0x0000000000000000000000000000000000000000000000000000000000000000",
      mode, paused, routeChangeNeeds: NEED[mode],
      risk,
    });
  }
  return { network, readAt: Number(now), authority: auth, rows };
}

async function main() {
  const network = process.argv[2] ?? "fork";
  const chain = pickChain(network);
  const pub = publicClient(chain);
  const chainId = await pub.getChainId();
  const dep = JSON.parse(readFileSync(root("deployments", network === "fork" ? "fork.local.json" : `${chainId}.json`), "utf8"));
  const extra = process.argv.slice(3).filter((x) => x.startsWith("0x")) as Hex[];
  const list = await migrationList(pub, network, dep.authority.address, [dep.vaults.A.address, dep.vaults.B.address, ...extra]);
  for (const r of list.rows) {
    console.log(`${r.vault} admin ${r.admin} exposed=${r.publicKeyExposed} held=${r.tusd8Held} owed=${r.stillOwed} monthsLeft=${r.monthsLeft} mode=${r.mode} commit=${r.liveCommit ?? "-"}${r.risk ? " RISK: " + r.risk : ""}`);
  }
  const file = root("results", `${network === "fork" ? "fork-" : ""}exposure-${chainId}.json`);
  writeJson(file, list);
  console.log(`wrote ${file}`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) main().catch((e) => { console.error(e); process.exit(1); });
