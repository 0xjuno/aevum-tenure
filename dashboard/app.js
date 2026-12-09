// Unbroken Payroll dashboard: four screens from one demo run (data/run.json) and the migration list (data/list.json).
// No build step. Diagrams are drawn at the box's real pixel width and redrawn on resize.
import { BRAND } from "./brand.js";
import { p1, p2, p3 } from "./product.js";
const EXPLORER = "https://explorer-test.qday.info";
const q = new URLSearchParams(location.search);
const DATA = q.get("data") || "data";
let NET = "testnet";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const t8 = (u, d = 2) => (Number(BigInt(u)) / 1e6).toFixed(d);
const short = (h, a = 6, b = 4) => (h ? `${h.slice(0, a)}…${h.slice(-b)}` : "");
const n0 = (x) => Number(x).toLocaleString("en-US");
function tx(h, a = 8, b = 6) {
  if (!h) return '<span class="sub">none</span>';
  return NET === "testnet"
    ? `<a class="mono" href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${short(h, a, b)}</a>`
    : `<span class="mono" title="${h}">${short(h, a, b)}</span>`;
}
function ad(a, a1 = 6, b1 = 4) {
  if (!a) return "";
  return NET === "testnet"
    ? `<a class="mono" href="${EXPLORER}/address/${a}" target="_blank" rel="noopener">${short(a, a1, b1)}</a>`
    : `<span class="mono" title="${a}">${short(a, a1, b1)}</span>`;
}
const crit = (...xs) => `<div class="crit">${xs.map(([n, p]) => `<span><b>${n}</b> ${p}</span>`).join("")}</div>`;
const head = (id, num, name, crits) => `<header class="sh"><span class="num">${num}</span><span class="name">${name}</span>${crit(...crits)}</header>`;

async function load(name) {
  const r = await fetch(`${DATA}/${name}.json`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${name}.json ${r.status}`);
  return r.json();
}

function stepsByKey(run) {
  const m = {};
  for (const s of run.steps) if (s.key) m[s.key] = s;
  return m;
}

const MODE_TAG = {
  LEGACY_OPEN: '<span class="tag ref">ECDSA only, no commit</span>',
  LEGACY_GUARDED: '<span class="tag que">Commit waiting</span>',
  HYBRID: '<span class="tag hyb">Hybrid ECDSA + ML-DSA-65</span>',
  FROZEN: '<span class="tag ref">Frozen</span>',
};
const NEEDS = {
  LEGACY_OPEN: "ECDSA alone, applied at once",
  LEGACY_GUARDED: "ECDSA alone is queued and dies when the credential registers",
  HYBRID: "ECDSA and ML-DSA-65 together",
  FROZEN: "Refused until the next commit registers",
};

function header(run) {
  const when = new Date(run.steps[0].time * 1000).toISOString().slice(0, 16).replace("T", " ");
  const net = run.network === "testnet" ? `QDay Aevum testnet, chain ${run.chainId}` : `Local copy of Aevum, chain ${run.chainId} (rehearsal)`;
  return `
  <div class="top"><div class="wrap">
    <div class="logo">${esc(BRAND.initial)}</div>
    <div><div class="brand">${esc(BRAND.name)}</div><div class="def">${esc(BRAND.line)}</div></div>
    <div class="chips"><span class="chip">Payroll and Vesting</span><span class="chip">${esc(net)}</span><span class="chip">Run ${when} UTC</span></div>
  </div></div>
  <nav class="nav"><div class="wrap">
    <a href="#product">Product</a><a href="#race">Commit race on chain</a><a href="#payroll">Pay on one time axis</a><a href="#how">How it works and evidence</a>
  </div></nav>`;
}

// Screen 1
function screenList(list, run, scan) {
  const rows = list.rows;
  const exposed = rows.filter((r) => r.publicKeyExposed).length;
  const held = rows.reduce((s, r) => s + BigInt(r.tusd8Held), 0n);
  const owed = rows.reduce((s, r) => s + BigInt(r.stillOwed), 0n);
  const moving = rows.filter((r) => r.mode !== "LEGACY_OPEN").length;
  const open = rows.filter((r) => r.mode === "LEGACY_OPEN").length;
  const months = Math.max(...rows.map((r) => r.monthsLeft));
  const name = (v) => (v.toLowerCase() === run.deployment.vaults.A.address.toLowerCase() ? "Vault A" : v.toLowerCase() === run.deployment.vaults.B.address.toLowerCase() ? "Vault B" : "Vault");
  const body = rows.map((r) => `
    <tr>
      <td data-h="Vault"><b>${name(r.vault)}</b><div>${ad(r.vault)}</div></td>
      <td data-h="Admin key">${ad(r.admin)}<div class="sub">nonce ${r.adminNonce}</div></td>
      <td data-h="Public key visible">${r.publicKeyExposed ? '<span class="tag ref">Yes</span>' : '<span class="tag ok">No</span>'}<div class="sub">${r.exposureEvidenceTx ? "first signed tx " + tx(r.exposureEvidenceTx, 6, 4) : "has signed transactions"}</div></td>
      <td data-h="tUSD8 held" class="r mono">${t8(r.tusd8Held)}</td>
      <td data-h="Still owed" class="r mono">${t8(r.stillOwed)}</td>
      <td data-h="Ends">${r.monthsLeft} months<div class="sub">demo: ${Math.round(r.secondsToEnd / 60)} min</div></td>
      <td data-h="Commit">${r.credentialRegistered ? "registered" : r.liveCommit !== null ? `#${r.liveCommit} waiting` : r.commits > 0 ? "expired" : "none"}</td>
      <td data-h="Mode">${MODE_TAG[r.mode]}</td>
      <td data-h="Changing a payee needs">${NEEDS[r.mode]}${r.risk ? `<div class="sub" style="color:var(--ref)">Commit before Q-Day</div>` : ""}</td>
    </tr>`).join("");
  return `
  <section class="screen" id="list">
    ${head("list", 1, "Migration list", [["Real-world use", 15], ["Safety, trust and control", 15]])}
    <h2 class="concl">${exposed} of ${rows.length} payroll admin keys have a visible public key. ${moving} ${moving === 1 ? "is" : "are"} migrating or hybrid; ${open} ${open === 1 ? "has" : "have"} no commit and ${open === 1 ? "is" : "are"} flagged.</h2>
    <p class="lead">Read from the chain: each vault's admin, whether that key has ever signed, what it still controls, and what signature a payee change needs today.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Admin keys with a visible public key</div><div class="v">${exposed} <small>of ${rows.length}</small></div><div class="s">Every signed transaction reveals it</div></div>
      <div class="tile"><div class="k">tUSD8 those keys control</div><div class="v">${t8(held)}</div><div class="s">Held in the vaults now</div></div>
      <div class="tile"><div class="k">Still owed to contractors</div><div class="v">${t8(owed)}</div><div class="s">Up to ${months} more monthly payments</div></div>
      <div class="tile"><div class="k">Committed or hybrid</div><div class="v">${moving} <small>of ${rows.length}</small></div><div class="s">${open} with no commit</div></div>
    </div>
    <table class="t stack"><thead><tr><th>Vault</th><th>Admin key</th><th>Public key visible</th><th class="r">tUSD8 held</th><th class="r">Still owed</th><th>Ends</th><th>Commit</th><th>Mode</th><th>Changing a payee needs</th></tr></thead><tbody>${body}</tbody></table>
    ${scan ? `<div class="key" style="margin-top:22px"><b>Aevum testnet today</b> (block ${n0(scan.summary.block)}, ${scan.summary.readAt.slice(0, 10)}): ${n0(scan.summary.exposedOwnerContracts)} of the ${n0(scan.summary.contractHolders)} contracts that hold tUSD8 answer owner() or admin() with a single ECDSA account whose public key is visible. What each owner can do differs per contract; the count is who holds the key. Read by scripts/aevum-scan.ts.</div>` : ""}
    <div class="two" style="margin-top:22px">
      <div class="box"><div class="bt">How the list is built</div><ul>
        <li>An EVM account's public key can be recovered from any transaction it signed, so an admin with nonce above 0 is exposed. The first signed transaction is the evidence.</li>
        <li>Held and owed come from the vault: tUSD8 balance, and unpaid months times amount for every schedule.</li>
        <li>Mode and the needed signature come from MigrationAuthority.modeOf for the admin.</li></ul></div>
      <div class="box"><div class="bt">Why a visible key matters for payroll</div><ul>
        <li>QDay: "For an address whose public key is already visible, that is as long as funds sit there". A four-year vesting schedule keeps its admin key in play for four years.</li>
        <li>NIST IR 8547 initial public draft (Nov 2024), Table 2: ECDSA at 128-bit security is disallowed after 2035.</li>
        <li>A commit must exist before the key is broken. Vaults without one are flagged here.</li></ul></div>
    </div>
  </section>`;
}

// Screen 2
function raceRows(run, S) {
  const k = stepsByKey(run);
  const t0 = k.commitE.time;
  const tl = Number(run.deployment.time.timelock);
  const rev = Number(run.deployment.time.reveal);
  const eta = k.queue ? Number(k.queue.events.find((e) => e.name === "ActionQueued")?.args.eta ?? 0) : 0;
  const end = Math.max(k.execQ?.time ?? 0, eta) + 8;
  const span = end - (t0 - 4);
  const pct = (t) => (((t - (t0 - 4)) / span) * 100).toFixed(2);
  const res = (s) => {
    if (!s) return "";
    if (s.status === "reverted") return `<span class="tag ref">Refused: ${esc((s.revert || "").replace(/\(.*\)$/, (m) => (m === "()" ? "" : m.replace(/\d{6,}/, "…"))))}</span>`;
    if (s.events.some((e) => e.name === "ActionQueued")) return '<span class="tag que">Queued, not applied</span>';
    if (s.events.some((e) => e.name === "QueuedVoided")) return '<span class="tag que">Voided</span>';
    if (s.events.some((e) => e.name === "CommitVoided")) return '<span class="tag hyb">Registered, hybrid on, #1 voided</span>';
    if (s.events.some((e) => e.name === "HybridVerified")) return '<span class="tag hyb">Applied with both signatures</span>';
    if (s.events.some((e) => e.name === "CredentialCommitted")) {
      const c = s.events.find((e) => e.name === "CredentialCommitted");
      return `<span class="tag ok">Commit #${c.args.index}</span>`;
    }
    return '<span class="tag ok">Done</span>';
  };
  const rows = [
    ["commitE", "Employer", "commitPQCCredential(hash of new key)", [t0, t0 + tl, "time lock"]],
    ["commitS", "Stand-in", "commitPQCCredential(its own key)", [k.commitS.time, k.commitS.time + tl, "its time lock"]],
    ["regNow", "Stand-in", "registerPQCCredential right away", null],
    ["queue", "Stand-in", "act(CHANGE_PAYEE) with ECDSA alone", [k.queue.time, eta, `waits ${eta - k.queue.time} s`]],
    ["regLater", "Stand-in", "registerPQCCredential after its own lock", null],
    ["regE", "Employer", "registerPQCCredential(reveal, ML-DSA-65 proof), sent by a relayer", null],
    ["hybridAct", "Employer", "actHybrid(CHANGE_PAYEE contractor 3), both signatures, sent by a relayer", null],
    ["ecdsaAgain", "Stand-in", "act(CHANGE_PAYEE) with ECDSA alone", null],
    ["pauseRefused", "Stand-in", "act(PAUSE) with ECDSA alone", null],
    ["execQ", "Stand-in", "executeQueued(payee change)", null],
  ].filter(([key]) => k[key]);
  const dot = (s) => (s.status === "reverted" ? "var(--ref)" : s.events.some((e) => /Queued/.test(e.name)) ? "var(--que)" : s.actor === "employer" || s.actor === "relayer" ? "var(--hyb-mid)" : "#6b7280");
  const html = rows.map(([key, who, what, bar]) => {
    const s = k[key];
    const b = bar ? `<div class="rbar" style="left:${pct(bar[0])}%;width:${(pct(bar[1]) - pct(bar[0])).toFixed(2)}%"><span>${bar[2]}</span></div>` : "";
    return `<div class="rrow">
      <div class="rt mono">+${s.time - t0}s</div>
      <div class="rw ${who === "Employer" ? "emp" : "sti"}">${who}</div>
      <div class="rc"><span class="mono">${esc(what)}</span></div>
      <div class="rk">${b}<i style="left:${pct(s.time)}%;background:${dot(s)}"></i></div>
      <div class="rr">${res(s)}</div>
      <div class="rg mono">${n0(s.gasUsed)}</div>
      <div class="rx">${tx(s.hash, 6, 4)}</div></div>`;
  }).join("");
  const ticks = [];
  for (let t = 0; t <= end - t0; t += 30) ticks.push(`<span style="left:${pct(t0 + t)}%">${t}s</span>`);
  return { html, ticks: ticks.join(""), t0, tl, rev };
}

function screenRace(run) {
  const k = stepsByKey(run);
  const { html, ticks } = raceRows(run);
  const dep = run.deployment;
  const order = [
    ["1", "ECDSA admin runs payroll", "act(ADD_SCHEDULE), act(ISSUE_SESSION)", k.schedule0, "ECDSA"],
    ["2", "Commit to the hash of a new ML-DSA-65 key", "commitPQCCredential", k.commitE, "ECDSA"],
    ["3", "Wait out the time lock", "30 days (demo 60 s)", null, ""],
    ["4", "Register: reveal the key and prove possession; the hybrid policy is on from this transaction", "registerPQCCredential (anyone may submit it)", k.regE, "ML-DSA-65 proof"],
    ["5", "Every admin action now needs both signatures; anyone may submit them", "actHybrid(action, {publicKey, sig, deadline, ecdsaSig})", k.hybridAct, "ECDSA + ML-DSA-65"],
    ["6", "Later: rotate or revoke the credential", "rotatePQCCredential, revokePQCCredential", null, "both keys"],
  ].map(([n, what, fn, s, sig]) => `
    <div class="ostep"><div class="on">${n}</div><div class="ob"><div class="ow">${what}</div>
      <div class="of mono">${esc(fn)}</div>
      <div class="sub">${s ? `${tx(s.hash, 6, 4)}${Number(s.gasUsed) > 1e6 ? `, ${n0(s.gasUsed)} gas` : ""}` : n === "6" ? "In tests: rotate, then the old key is refused; revoke freezes until a new commit registers" : "Payments continue (screen 3)"}${sig ? ` <span class="tag ${sig === "ECDSA" ? "ecdsa" : sig === "both keys" ? "hyb" : "hyb"}">${sig}</span>` : ""}</div></div></div>`).join("");
  return `
  <section class="screen" id="race">
    ${head("race", "E1", "Commit race, on chain", [["Innovation and originality", 20], ["Safety, trust and control", 15], ["Demo", 10]])}
    <h2 class="concl">The stand-in signed with the same ECDSA key as the employer and still lost: the older commit won, two registration attempts were refused on chain, and the queued payee change died.</h2>
    <p class="lead">The stand-in plays whoever derives the employer's ECDSA key after Q-Day. ECDSA cannot tell the two apart; the order of commits can.</p>
    <h3>On chain, in order <span class="hint">time from the employer's commit; 60 s here stands for 30 days</span></h3>
    <div class="race">
      <div class="rrow rhead"><div class="rt">Time</div><div class="rw">Who</div><div class="rc">Call</div><div class="rk"><div class="rticks">${ticks}</div></div><div class="rr">Result</div><div class="rg">Gas</div><div class="rx">Tx</div></div>
      ${html}
    </div>
    <div class="two" style="margin-top:22px">
      <div>
        <h3 style="margin-top:0">Migration order <span class="hint">QDay PQC roadmap model, with a commit first</span></h3>
        <div class="order">${order}</div>
      </div>
      <div>
        <div class="key" style="margin-top:0"><b>Rule:</b> the earliest live commit of an account wins. A commit can be registered only after its time lock and within its reveal window, with an ML-DSA-65 signature by the committed key over a digest bound to that commit. Anyone may submit it, and the hybrid policy is on from that transaction. After that every admin action carries both signatures and a deadline and can also be submitted by anyone, so the holder of the old key can neither censor the owner nor hold a signed action back for later. While a commit waits, ECDSA-only changes to where money goes are queued for longer than the commit can live and die at registration.</div>
        <div class="box"><div class="bt">Verification cost on Aevum</div><ul>
          <li>Registration with its ML-DSA-65 check: ${n0(k.regE.gasUsed)} gas. A hybrid admin action: ${n0(k.hybridAct.gasUsed)} gas, about ${(Number(k.hybridAct.gasUsed) / 1e9).toFixed(4)} tQDAY at 1 gwei.</li>
          <li>Verifier ${ad(dep.verifier.address)}: eth-act/ml-dsa-fv v3, ${n0(dep.verifier.bytes)} bytes, identical to the upstream file.</li></ul></div>
        <div class="box" style="margin-top:12px"><div class="bt">Known limits</div><ul>
          <li>The commit has to exist before the ECDSA key is broken.</li>
          <li>If the employer misses its own reveal window, a later commit can register (test_limit_ownerMissesRevealWindow).</li>
          <li>While a commit waits, the ECDSA holder can pause pay or issue a session (the owner can undo both at once); neither can send money anywhere new.</li>
          <li>A pause slipped in just before registration stays until the owner undoes it with both signatures, which any relayer can submit.</li></ul></div>
      </div>
    </div>
  </section>`;
}

// Screen 3
function screenPayroll(run) {
  const k = stepsByKey(run);
  const dep = run.deployment;
  const S = Number(run.timeline.scheduleStart);
  const P = Number(run.timeline.period);
  const vA = dep.vaults.A.address.toLowerCase();
  const pays = run.steps.filter((s) => /^pay\d$/.test(s.key || ""));
  const paid = pays.flatMap((s) => s.events.filter((e) => e.name === "Paid" && e.address.toLowerCase() === vA).map((e) => ({ s, e })));
  const months = pays.length;
  const c = run.checks;
  const migr = run.steps.filter((s) => s.actor !== "agent" && !/^schedule|^session/.test(s.key || ""));
  const A0 = Math.min(run.steps[0].time, S - 0.35 * P);
  const end = S + (months + 0.45) * P;
  const x = (t) => (((t - A0) / (end - A0)) * 100).toFixed(2);
  const payees = dep.vaults.A.payees;
  const changes = run.steps.flatMap((s) => s.events.filter((e) => e.name === "PayeeChanged" && e.address.toLowerCase() === vA).map((e) => ({ s, e })));
  const lane = (i) => {
    const marks = paid.filter(({ e }) => Number(e.args.scheduleId) === i).map(({ s, e }) =>
      `<i class="pm" style="left:${x(s.time)}%" title="month ${e.args.periodIndex}"></i><span class="pl" style="left:${x(s.time)}%">${t8(e.args.amount)}</span>`).join("");
    const ch = changes.filter(({ e }) => Number(e.args.id) === i);
    const chMarks = ch.map(({ s }) => `<i class="pc" style="left:${x(s.time)}%"></i><span class="pcl" style="left:${x(s.time)}%">new address, both signatures</span>`).join("");
    const name = ch.length ? `${short(payees[i], 6, 4)} → ${short(ch[ch.length - 1].e.args.newPayee, 6, 4)}` : short(payees[i], 6, 4);
    return `<div class="plane"><div class="pn">Payee ${i + 1} <span class="mono sub">${name}</span></div><div class="pk">${marks}${chMarks}</div></div>`;
  };
  const band = (a, b, cls, label) => `<div class="band ${cls}" style="left:${x(a)}%;width:${(x(b) - x(a)).toFixed(2)}%"><span>${label}</span></div>`;
  const tc = k.commitE.time, tr = k.regE.time;
  const bands = band(A0, tc, "b-ecdsa", "ECDSA only") + band(tc, tr, "b-que", "Commit waiting") + band(tr, end, "b-hyb", "Hybrid");
  const ticks = Array.from({ length: months + 1 }, (_, m) => `<span style="left:${x(S + m * P)}%">Month ${m}</span>`).join("");
  const rows = pays.map((s) => {
    const ev = s.events.filter((e) => e.name === "Paid" && e.address.toLowerCase() === vA);
    const m = Number(ev[0].args.periodIndex);
    const amt = [0, 1, 2].map((i) => { const e = ev.find((x) => Number(x.args.scheduleId) === i); return e ? t8(e.args.amount) : ""; });
    return `<tr><td data-h="Month">${m}</td>${amt.map((a, i) => `<td data-h="Payee ${i + 1}" class="r mono">${a}</td>`).join("")}
      <td data-h="Paid" class="mono">${s.time - (S + m * P)} s after due</td><td data-h="Admin mode then">${modeAt(s.time, k)}</td><td data-h="Tx (3 transfers)">${tx(s.hash, 6, 4)}</td></tr>`;
  }).join("");
  const capA = dep.vaults.A.perMonth.reduce((s, v) => s + BigInt(v), 0n);
  return `
  <section class="screen" id="payroll">
    ${head("payroll", "E2", "Pay on one time axis", [["User experience", 15], ["Real-world use", 15], ["Technical quality", 15]])}
    <h2 class="concl">Pay never stopped: months 0 to ${months - 1} were paid on time while the admin key migrated, and the vault balance moved only by those payments.</h2>
    <p class="lead">The payroll agent holds only a session key. Migration changes who may redirect money, not whether the scheduled money flows.</p>
    <div class="tiles">
      <div class="tile"><div class="k">Months paid on time</div><div class="v">${c.monthsPaidA} <small>of ${months}</small></div><div class="s">${c.paymentsA} transfers to 3 contractors</div></div>
      <div class="tile"><div class="k">tUSD8 moved by migration txs</div><div class="v">${c.tusd8TransfersInMigrationTxs}</div><div class="s">Across ${migr.length} admin and stand-in txs</div></div>
      <div class="tile"><div class="k">Vault A balance</div><div class="v" style="font-size:22px">${t8(c.vaultA.startBalance)} → ${t8(c.vaultA.endBalance)}</div><div class="s">Down by exactly the ${t8(c.vaultA.paidByAgent)} paid. Test amounts.</div></div>
      <div class="tile"><div class="k">Payee 1 address</div><div class="v" style="font-size:22px">${c.payee0Unchanged ? "Unchanged" : "Changed"}</div><div class="s">The stand-in's payee changes and pause all failed</div></div>
    </div>
    <h3>Payments and the admin key on one time axis <span class="hint">60 s here stands for one month</span></h3>
    <div class="ptl">
      ${[0, 1, 2].map(lane).join("")}
      <div class="plane"><div class="pn">Admin key</div><div class="pk">${bands}</div></div>
      <div class="plane ax"><div class="pn"></div><div class="pk">${ticks}</div></div>
    </div>
    <div class="two wide-left" style="margin-top:8px">
      <div><h3>Payments <span class="hint">Vault A, test amounts in tUSD8</span></h3>
        <table class="t stack"><thead><tr><th>Month</th><th class="r">Payee 1</th><th class="r">Payee 2</th><th class="r">Payee 3</th><th>Paid</th><th>Admin mode then</th><th>Tx (3 transfers)</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div><h3>Agent session</h3><div class="box">
        <div class="mono">${ad(dep.agent)}</div>
        <ul><li>Can: pay the due month of each listed schedule, at most ${t8(capA)} tUSD8 per month, until month ${dep.vaults.A.months + 1}.</li>
        <li>Cannot: add or change payees, change amounts, claw back, or send tUSD8 anywhere else.</li>
        <li>Each month pays once: a second call in the same month is refused (NothingDue); over the cap is refused (OverCap).</li></ul></div></div>
    </div>
  </section>`;
}

function modeAt(t, k) {
  if (t < k.commitE.time) return '<span class="tag ecdsa">ECDSA only</span>';
  if (t < k.regE.time) return '<span class="tag que">Commit waiting</span>';
  return '<span class="tag hyb">Hybrid</span>';
}

// Screen 4
function screenHow(run, tests) {
  const dep = run.deployment;
  const k = stepsByKey(run);
  const grade = [
    ["Pay a due month", "Agent session key", "Agent session key", "Agent session key"],
    ["Issue or revoke a session, pause, unpause", "ECDSA, at once", "ECDSA, at once", "ECDSA + ML-DSA-65"],
    ["Change payee, amount or length; add schedule; claw back; set treasury", "ECDSA, at once", "ECDSA is queued 60 days and 1 s (demo 121 s) and dies at registration", "ECDSA + ML-DSA-65"],
    ["Register the committed key", "", "Anyone submits; ML-DSA-65 proof", ""],
    ["Rotate the credential", "", "", "Old and new key"],
    ["Revoke the credential", "", "", "Hybrid; places the next commit in the same tx; frozen until it registers"],
  ].map((r) => `<tr><td data-h="Action">${r[0]}</td><td data-h="No commit">${r[1]}</td><td data-h="Commit waiting">${r[2]}</td><td data-h="Hybrid">${r[3]}</td></tr>`).join("");
  const contracts = [
    ["ML-DSA-65 verifier", dep.verifier.address, dep.verifier.deployTx, `eth-act/ml-dsa-fv v3, unmodified, ${n0(dep.verifier.bytes)} bytes, CREATE2 with our salt`],
    ["MigrationAuthority", dep.authority.address, dep.authority.deployTx, "commit, time lock, register, hybrid policy, rotate, revoke"],
    ["PayrollVault A", dep.vaults.A.address, dep.vaults.A.deployTx, "the employer that migrates"],
    ["PayrollVault B", dep.vaults.B.address, dep.vaults.B.deployTx, "an employer with no commit"],
    ["tUSD8", dep.tusd8, null, "QDay test stablecoin, 6 decimals"],
  ].map((r) => `<tr><td data-h="Contract"><b>${r[0]}</b></td><td data-h="Address">${ad(r[1], 10, 8)}</td><td data-h="Deploy tx">${tx(r[2], 6, 4)}</td><td data-h="Role">${r[3]}</td></tr>`).join("");
  const T = dep.time;
  const timeRows = [
    ["One month (pay period)", "30 days", `${T.period} s`], ["Time lock after a commit", "30 days", `${T.timelock} s`],
    ["Reveal window after the lock", "30 days", `${T.reveal} s`], ["ECDSA-only route change wait", "60 days and 1 s", `${Number(T.timelock) + Number(T.reveal) + 1} s`],
    ["Schedule length", "48 months", `${T.months} min`],
  ].map((r) => `<tr><td data-h="Value">${r[0]}</td><td data-h="Production">${r[1]}</td><td data-h="This demo" class="mono">${r[2]}</td></tr>`).join("");
  const crits = [
    ["User experience and presentation (15)", "Four screens: the list, the race, payroll, how it works. Every refusal shows its reason in plain words.", "This page"],
    ["Demo (10)", `One command runs all three steps on Aevum and writes every hash: ${run.steps.length} transactions in this run.`, "scripts/demo.ts, screens 2 and 3"],
    ["Documentation (10)", "README: structure, roadmap mapping, reproduce steps, limits.", "README.md"],
    ["Innovation and originality (20)", "Migrating an admin key that already runs money, with a commit race rule and pay that never stops.", "Screen 2"],
    ["Technical quality and platform integration (15)", "ML-DSA-65 verified on chain, scoped session key with cap and expiry, QDay SDK key derivation matched byte for byte.", "Screens 2 and 4, tests"],
    ["Real-world use and market (15)", "Payroll and vesting run for years under one admin key; the list shows which ones are exposed.", "Screen 1"],
    ["Safety, trust and control (15)", "Agent cannot redirect money; ECDSA alone cannot after migration; refused attempts are on chain.", "Screens 2 and 3, attack tests"],
  ].map((r) => `<tr><td data-h="Criterion"><b>${r[0]}</b></td><td data-h="What we did">${r[1]}</td><td data-h="Where to look">${r[2]}</td></tr>`).join("");
  const tt = tests || {};
  return `
  <section class="screen" id="how">
    ${head("how", "E3", "How it works and evidence", [["Documentation", 10], ["Technical quality and platform integration", 15]])}
    <h2 class="concl">Two contracts and one unmodified ML-DSA-65 verifier. The employer's transactions stay ECDSA-signed; after registration every admin action also carries an ML-DSA-65 signature that the chain checks.</h2>
    <div class="diagram" id="arch"></div>
    <div class="two" style="margin-top:6px">
      <div><h3>What each action needs</h3>
        <table class="t stack"><thead><tr><th>Action</th><th>No commit</th><th>Commit waiting</th><th>Hybrid</th></tr></thead><tbody>${grade}</tbody></table></div>
      <div><h3>Demo clock and production values</h3>
        <table class="t stack"><thead><tr><th>Value</th><th>Production</th><th>This demo</th></tr></thead><tbody>${timeRows}</tbody></table>
        <div class="tiles" style="grid-template-columns:repeat(3,1fr);margin:16px 0 0">
          <div class="tile"><div class="k">Contract tests</div><div class="v">${tt.forge ?? ""}</div><div class="s">${tt.attacks ?? ""} attacks with the real verifier</div></div>
          <div class="tile"><div class="k">Race orderings fuzzed</div><div class="v">${n0(tt.raceRuns ?? 0)}</div><div class="s">Owner always wins</div></div>
          <div class="tile"><div class="k">48 months on Aevum copy</div><div class="v">${tt.months48 ? "Pass" : ""}</div><div class="s">Real tUSD8, migration in month 6</div></div>
        </div></div>
    </div>
    <h3>Contracts <span class="hint">${esc(run.network === "testnet" ? "Aevum testnet" : "local Aevum copy")}</span></h3>
    <table class="t stack"><thead><tr><th>Contract</th><th>Address</th><th>Deploy tx</th><th>Role</th></tr></thead><tbody>${contracts}</tbody></table>
    <h3>Judging criteria and where to look</h3>
    <table class="t stack"><thead><tr><th>Criterion</th><th>What we did</th><th>Where to look</th></tr></thead><tbody>${crits}</tbody></table>
  </section>`;
}

// Architecture diagram, drawn at the container's pixel width.
function drawArch(el, run) {
  const dep = run.deployment;
  const W = Math.floor(el.getBoundingClientRect().width);
  const sa = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const boxes = {
    emp: ["Employer", ["ECDSA admin key signs each tx", "ML-DSA-65 key from 18 words"], sa(dep.vaults.A.admin)],
    auth: ["MigrationAuthority", ["commit, time lock, earliest wins", "register = hybrid on; rotate, revoke"], sa(dep.authority.address)],
    ver: ["ML-DSA-65 verifier", ["eth-act/ml-dsa-fv v3, unmodified", "pk 1952 B, sig 3309 B, empty context"], sa(dep.verifier.address)],
    agent: ["Payroll agent", ["session key only", "cap per month, expiry"], sa(dep.agent)],
    vault: ["PayrollVault", ["schedules, sessions", "graded admin actions, queue"], sa(dep.vaults.A.address)],
    pay: ["tUSD8 to payees", ["3 contractors", "one transfer per due month"], sa(dep.tusd8)],
  };
  if (W < 720) {
    el.innerHTML = `<ol class="archlist">${[
      ["emp", "signs the commit and every admin action"], ["auth", "checks the ML-DSA-65 signature through the verifier"], ["ver", "returns 1 for a valid signature"],
      ["vault", "asks MigrationAuthority which signature an action needs"], ["agent", "calls pay(ids) within its session"], ["pay", "receives each due month"],
    ].map(([id, verb]) => `<li><b>${boxes[id][0]}</b> <span class="mono sub">${boxes[id][2]}</span><div class="sub">${boxes[id][1].join(", ")}</div><div>${verb}</div></li>`).join("")}</ol>`;
    return;
  }
  const gap = Math.round(W * 0.14), bw = Math.floor((W - 2 * gap) / 3), bh = 92, rowGap = 74, H = 2 * bh + rowGap + 24;
  const pos = { emp: [0, 0], auth: [1, 0], ver: [2, 0], agent: [0, 1], vault: [1, 1], pay: [2, 1] };
  const X = (c) => c * (bw + gap), Y = (r) => 8 + r * (bh + rowGap);
  const box = (id) => {
    const [c, r] = pos[id]; const [t, lines, a] = boxes[id];
    const fill = id === "ver" || id === "auth" ? "#f0fdf4" : "#ffffff";
    const stroke = id === "ver" || id === "auth" ? "#10b981" : "#d1d5db";
    return `<g><rect x="${X(c) + 0.5}" y="${Y(r) + 0.5}" width="${bw - 1}" height="${bh - 1}" rx="10" fill="${fill}" stroke="${stroke}"/>
      <text x="${X(c) + 14}" y="${Y(r) + 24}" font-size="14" font-weight="700" fill="#111827">${t}</text>
      <text x="${X(c) + bw - 14}" y="${Y(r) + 24}" font-size="11.5" fill="#6b7280" text-anchor="end" class="m">${a}</text>
      ${lines.map((l, i) => `<text x="${X(c) + 14}" y="${Y(r) + 50 + i * 19}" font-size="12.5" fill="#374151">${esc(l)}</text>`).join("")}</g>`;
  };
  // Arrow heads are drawn as triangles (no SVG markers), so the diagram survives the Figma import unchanged.
  const head = (x, y, ang) => {
    const c = Math.cos(ang), s = Math.sin(ang), L = 8, W2 = 4;
    const p = (dx, dy) => `${(x + dx * c - dy * s).toFixed(1)},${(y + dx * s + dy * c).toFixed(1)}`;
    return `<path d="M ${p(0, 0)} L ${p(-L, -W2)} L ${p(-L, W2)} Z" fill="#4b5563"/>`;
  };
  const arrow = (x1, y1, x2, y2, label, lx, ly, anchor = "middle") => `
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#4b5563" stroke-width="1.4"/>${head(x2, y2, Math.atan2(y2 - y1, x2 - x1))}
    <text x="${lx}" y="${ly}" font-size="11.5" fill="#374151" text-anchor="${anchor}">${esc(label)}</text>`;
  const midY0 = Y(0) + bh / 2, midY1 = Y(1) + bh / 2;
  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    ${arrow(X(0) + bw, midY0 - 10, X(1) - 2, midY0 - 10, "commit, then register", X(0) + bw + gap / 2, midY0 - 30)}
    <text x="${X(0) + bw + gap / 2}" y="${midY0 - 17}" font-size="11.5" fill="#374151" text-anchor="middle">(anyone may submit)</text>
    ${arrow(X(1) + bw, midY0, X(2) - 2, midY0, "pk, sig, digest", X(1) + bw + gap / 2, midY0 - 10)}
    <text x="${X(1) + bw + gap / 2}" y="${midY0 + 18}" font-size="11.5" fill="#374151" text-anchor="middle">1 if the signature is valid</text>
    ${arrow(X(1) + bw / 2, Y(1) - 2 + 0, X(1) + bw / 2, Y(0) + bh + 2, "", 0, 0)}
    <text x="${X(1) + bw / 2 + 10}" y="${Y(0) + bh + rowGap / 2 - 4}" font-size="11.5" fill="#374151">modeOf, verifyHybrid(action)</text>
    <path d="M ${X(0) + bw * 0.62} ${Y(0) + bh} C ${X(0) + bw * 0.62} ${Y(0) + bh + 40}, ${X(1) - 40} ${midY1 - 26}, ${X(1) - 2} ${midY1 - 26}" fill="none" stroke="#4b5563" stroke-width="1.4"/>${head(X(1) - 2, midY1 - 26, 0)}
    <text x="${X(0) + bw * 0.62 - 8}" y="${Y(0) + bh + 30}" font-size="11.5" fill="#374151" text-anchor="end">act(action, pk, sig)</text>
    ${arrow(X(0) + bw, midY1 + 14, X(1) - 2, midY1 + 14, "pay(ids)", X(0) + bw + gap / 2, midY1 + 6)}
    ${arrow(X(1) + bw, midY1, X(2) - 2, midY1, "transfer", X(1) + bw + gap / 2, midY1 - 8)}
    ${Object.keys(pos).map(box).join("")}
  </svg>`;
  el.innerHTML = svg;
}

async function main() {
  const app = document.getElementById("app");
  try {
    const [run, list] = await Promise.all([load("run"), load("list")]);
    let tests = null, scan = null;
    try { tests = await load("tests"); } catch { tests = null; }
    try { scan = await load("scan"); } catch { scan = null; }
    NET = run.network;
    const only = q.get("only");
    const phones = { p1: () => p1(list, run, scan), p2: () => p2(run), p3: () => p3(run) };
    if (only && phones[only]) {
      document.body.style.background = "#f2f4f6";
      app.innerHTML = phones[only]().replace('class="phone"', 'class="phone solo"');
      window.__tenure = { ready: true };
      return;
    }
    const parts = { race: () => screenRace(run), payroll: () => screenPayroll(run), how: () => screenHow(run, tests) };
    const product = `<div id="product" class="section-title">Product<b>What the employer sees</b></div>
      <div class="products">${p1(list, run, scan)}${p2(run)}${p3(run)}</div>
      <div id="evidence" class="section-title">Evidence<b>Every step on chain, and how it works</b></div>`;
    const body = only && parts[only] ? parts[only]() : product + Object.values(parts).map((f) => f()).join("");
    app.innerHTML = header(run) + `<main class="wrap">${body}
      <div class="foot">Data: ${esc(run.network)} run, ${run.steps.length} transactions, read from the result file written by scripts/demo.ts and from the chain by scripts/exposure.ts.</div></main>`;
    const arch = document.getElementById("arch");
    if (arch) {
      drawArch(arch, run);
      let w = 0;
      new ResizeObserver(() => { const nw = arch.getBoundingClientRect().width; if (Math.abs(nw - w) > 1) { w = nw; drawArch(arch, run); } }).observe(arch);
    }
    const id = q.get("screen");
    if (id) document.getElementById(id)?.scrollIntoView();
    window.__tenure = { ready: true };
  } catch (e) {
    app.innerHTML = `<div class="wrap"><p>Could not load data: ${esc(e.message)}</p></div>`;
    window.__tenure = { ready: true, error: String(e) };
  }
}
main();
