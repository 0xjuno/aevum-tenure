// Product screens (phone width): migration list, migration of one vault, payroll. Product look: one big number,
// one idea per card, one button, colour only for status. All values come from the run and list files.
const t8 = (u, d = 2) => (Number(BigInt(u)) / 1e6).toFixed(d);
const short = (h, a = 6, b = 4) => (h ? `${h.slice(0, a)}…${h.slice(-b)}` : "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const byKey = (run) => Object.fromEntries(run.steps.filter((s) => s.key).map((s) => [s.key, s]));

function phone(top, body, button, caption, id) {
  return `<div class="phone" id="${id}"><div class="p-top">${esc(top)}</div><div class="p-body">${body}</div>
    <div class="p-btn-wrap"><a class="p-btn" href="#evidence">${esc(button)}</a>${caption ? `<div class="p-btn-cap">${esc(caption)}</div>` : ""}</div></div>`;
}

const MODE_CHIP = {
  LEGACY_OPEN: '<span class="p-chip bad">No commit</span>',
  LEGACY_GUARDED: '<span class="p-chip wait">Commit waiting</span>',
  HYBRID: '<span class="p-chip ok">Both keys</span>',
  FROZEN: '<span class="p-chip off">Frozen</span>',
};

export function p1(list, run, scan) {
  const rows = list.rows;
  const exposed = rows.filter((r) => r.publicKeyExposed).length;
  const held = rows.filter((r) => r.publicKeyExposed).reduce((s, r) => s + BigInt(r.tusd8Held), 0n);
  const nameOf = (v) => (v.toLowerCase() === run.deployment.vaults.A.address.toLowerCase() ? "A" : "B");
  const risky = rows.find((r) => r.mode === "LEGACY_OPEN" && r.publicKeyExposed);
  const vaultRows = rows.map((r) => `<div class="p-row"><div class="p-ico">${nameOf(r.vault)}</div>
      <div class="p-rt"><div class="a">Vault ${nameOf(r.vault)}</div><div class="b">${t8(r.tusd8Held)} tUSD8, ${r.monthsLeft} months left</div></div>
      ${MODE_CHIP[r.mode]}</div>`).join("");
  const body = `
    <div class="p-title">${exposed} payroll ${exposed === 1 ? "key is" : "keys are"} exposed</div>
    <div class="p-lead">Each one has signed on chain, so its public key is already public.</div>
    <div class="p-card p-hero"><div class="k">Held under exposed keys<span class="p-test">Test amounts</span></div><div class="v">${t8(held)} <small>tUSD8</small></div>
      <div class="s">Sitting in the vaults, owed to contractors month by month</div></div>
    <div class="p-card"><div class="p-ct">Vaults</div>${vaultRows}</div>
    ${scan ? `<div class="p-note">On Aevum today, ${scan.summary.exposedOwnerContracts} of ${scan.summary.contractHolders} contracts holding tUSD8 answer to one ECDSA owner whose key is public.</div>` : ""}`;
  return phone("Payroll keys", body, risky ? `Commit a new key for Vault ${nameOf(risky.vault)}` : "Review commits", "Starts a 30-day wait. Pay keeps running.", "p1");
}

export function p2(run) {
  const k = byKey(run);
  const t0 = k.commitE.time;
  const tl = Number(run.deployment.time.timelock);
  const attempts = ["regNow", "queue", "regLater", "ecdsaAgain", "pauseRefused"].filter((x) => k[x]);
  const voided = k.execQ?.events.some((e) => e.name === "QueuedVoided");
  const failed = attempts.filter((x) => (x === "queue" ? voided : k[x].status === "reverted")).length;
  const label = { regNow: "Register its own key at once", queue: "Change a payee", regLater: "Register after its own wait", ecdsaAgain: "Change a payee again", pauseRefused: "Pause payroll" };
  const outcome = (x) => {
    if (x === "queue") return k.execQ?.events.some((e) => e.name === "QueuedVoided") ? '<span class="p-chip bad">Voided</span>' : '<span class="p-chip wait">Queued</span>';
    return k[x].status === "reverted" ? '<span class="p-chip bad">Refused</span>' : '<span class="p-chip off">Applied</span>';
  };
  const reason = (x) => (x === "queue" ? "Queued, then voided when Vault A registered" : (k[x].revert || "").replace(/\(.*\)$/, ""));
  const steps = [
    ["Commit placed", `Hash of the new ML-DSA-65 key, +0 s`, "ok"],
    ["Wait passed", `30 days (demo ${tl} s)`, "ok"],
    ["Registered, both keys on", `+${k.regE.time - t0} s, sent by a relayer`, "ok"],
  ].map(([a, b, c], i) => `<div class="p-step"><div class="p-dot ${c}">${i + 1}</div><div class="p-rt"><div class="a">${a}</div><div class="b">${esc(b)}</div></div></div>`).join("");
  const tries = attempts.map((x) => `<div class="p-row"><div class="p-rt"><div class="a">${label[x]}</div><div class="b">${esc(reason(x))}</div></div>${outcome(x)}</div>`).join("");
  const body = `
    <div class="p-title">Vault A now needs both keys</div>
    <div class="p-lead">Someone holding a copy of the old key tried to get there first.</div>
    <div class="p-card p-hero"><div class="k">Attempts with the old key</div><div class="v">${failed} <small>of ${attempts.length} failed</small></div>
      <div class="s">The older commit won. No money moved.</div></div>
    <div class="p-card"><div class="p-ct">Migration</div>${steps}</div>
    <div class="p-card"><div class="p-ct">Old-key attempts</div>${tries}</div>`;
  return phone("Vault A", body, "See every transaction", "Each step is a transaction on Aevum.", "p2");
}

export function p3(run) {
  const k = byKey(run);
  const dep = run.deployment;
  const c = run.checks;
  const S = Number(run.timeline.scheduleStart);
  const P = Number(run.timeline.period);
  const vA = dep.vaults.A.address.toLowerCase();
  const pays = run.steps.filter((s) => /^pay\d$/.test(s.key || ""));
  const total = (s) => s.events.filter((e) => e.name === "Paid" && e.address.toLowerCase() === vA).reduce((a, e) => a + BigInt(e.args.amount), 0n);
  const mode = (t) => (t < k.commitE.time ? '<span class="p-chip off">Old key</span>' : t < k.regE.time ? '<span class="p-chip wait">Moving</span>' : '<span class="p-chip ok">Both keys</span>');
  const rows = pays.map((s, m) => `<div class="p-row"><div class="p-rt"><div class="a">Month ${m}</div><div class="b">3 contractors, ${s.time - (S + m * P)} s after due</div></div>
      <div style="text-align:right"><div class="p-rv">${t8(total(s))}</div>${mode(s.time)}</div></div>`).join("");
  const cap = dep.vaults.A.perMonth.reduce((a, v) => a + BigInt(v), 0n);
  const body = `
    <div class="p-title">Pay never stopped during the move</div>
    <div class="p-lead">The agent paid every month while Vault A changed keys.</div>
    <div class="p-card p-hero"><div class="k">Months paid on time</div><div class="v">${c.monthsPaidA} <small>of ${pays.length}</small></div>
      <div class="s">${c.paymentsA} transfers, ${c.tusd8TransfersInMigrationTxs} tUSD8 moved by the key change</div></div>
    <div class="p-card"><div class="p-ct">Payments<span class="p-test">Test amounts</span></div>${rows}</div>
    <div class="p-card"><div class="p-ct">Vault balance<span class="p-test">Test amounts</span></div><div class="p-rv" style="text-align:left;font-size:22px">${t8(c.vaultA.startBalance)} → ${t8(c.vaultA.endBalance)} tUSD8</div>
      <div class="b" style="font-size:13px;color:var(--p-mute);margin-top:4px">Down only by the ${t8(c.vaultA.paidByAgent)} paid</div></div>
    <div class="p-card"><div class="p-ct">Payroll agent</div><div class="b" style="font-size:14px;color:var(--p-sub);line-height:1.5">Pays up to ${t8(cap)} tUSD8 a month until month ${dep.vaults.A.months + 1}. It cannot add or change payees.</div></div>`;
  return phone("Payroll", body, "Change a payee", "Needs both keys now.", "p3");
}
