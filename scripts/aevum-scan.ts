// Aevum-wide exposure count (read only): contracts that hold tUSD8 and answer owner() or admin() with a plain
// account whose public key is visible (nonce > 0). Holders come from the explorer API, the rest from RPC.
//   node scripts/aevum-scan.ts            writes results/aevum-scan-44005.json
import { getAddress, type Hex } from "viem";
import { EXPLORER, TUSD8, aevumTestnet, publicClient } from "./lib/chain.ts";
import { root, writeJson } from "./lib/contracts.ts";

const pub = publicClient(aevumTestnet);
type Holder = { address: { hash: string; is_contract: boolean; name?: string | null }; value: string };

async function holders(): Promise<Holder[]> {
  const out: Holder[] = [];
  let params = "";
  for (let page = 0; page < 60; page++) {
    const r = await fetch(`${EXPLORER}/api/v2/tokens/${TUSD8}/holders${params}`);
    if (!r.ok) throw new Error(`holders ${r.status}`);
    const j = (await r.json()) as { items: Holder[]; next_page_params: Record<string, string> | null };
    out.push(...j.items);
    if (!j.next_page_params) break;
    params = "?" + new URLSearchParams(Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)])).toString();
  }
  return out;
}

async function controller(addr: Hex): Promise<{ via: string; who: Hex } | null> {
  for (const [via, sel] of [["owner()", "0x8da5cb5b"], ["admin()", "0xf851a440"]] as const) {
    try {
      const r = await pub.call({ to: addr, data: sel });
      if (r.data && r.data.length === 66) {
        const who = getAddress("0x" + r.data.slice(26)) as Hex;
        if (who !== "0x0000000000000000000000000000000000000000") return { via, who };
      }
    } catch { /* no such function */ }
  }
  return null;
}

const all = await holders();
const contracts = all.filter((h) => h.address.is_contract && BigInt(h.value) > 0n);
const rows = [];
for (const h of contracts) {
  const addr = getAddress(h.address.hash) as Hex;
  const c = await controller(addr);
  let kind = "no owner() or admin()", nonce = null as number | null;
  if (c) {
    const code = await pub.getCode({ address: c.who });
    if (code && code !== "0x") kind = "contract owner (multisig, account or proxy admin)";
    else { nonce = await pub.getTransactionCount({ address: c.who }); kind = nonce > 0 ? "ECDSA owner, public key visible" : "ECDSA owner, no signed tx yet"; }
  }
  rows.push({ contract: addr, name: h.address.name ?? null, tusd8: h.value, via: c?.via ?? null, owner: c?.who ?? null, ownerNonce: nonce, kind });
}
const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((s, r) => s + BigInt(r.tusd8), 0n);
const exposed = rows.filter((r) => r.kind === "ECDSA owner, public key visible");
const summary = {
  readAt: new Date().toISOString(), block: Number(await pub.getBlockNumber()),
  holders: all.length, contractHolders: contracts.length,
  exposedOwnerContracts: exposed.length, tusd8UnderExposedOwners: sum((r) => r.kind === "ECDSA owner, public key visible"),
  tusd8InContracts: sum(() => true),
  byKind: Object.fromEntries([...new Set(rows.map((r) => r.kind))].map((k) => [k, rows.filter((r) => r.kind === k).length])),
};
writeJson(root("results", "aevum-scan-44005.json"), { summary, rows: rows.sort((a, b) => (BigInt(b.tusd8) > BigInt(a.tusd8) ? 1 : -1)) });
console.log(JSON.stringify(summary, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
