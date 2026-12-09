# Unbroken Payroll

Unbroken Payroll moves the admin key of a payroll that is already running from ECDSA to a hybrid ECDSA and ML-DSA-65 policy on QDay Aevum. Contractors keep getting paid every month while it happens, and the vault's tUSD8 never moves.

Track: Payroll and Vesting. Network: QDay Aevum testnet, chain 44005.

## For judges

Demo video: [VIDEO_URL]. Live screens: [LIVE_URL]. Every number below is read from the result file of one run (`results/`), not typed by hand. The run is one command: `node scripts/demo.ts testnet`.

Contracts on Aevum testnet. The explorer's source verification is not working yet (QDay starter kit README), so the source for these addresses is this repository at the commit tagged for the submission.

<!-- gen:contracts -->
> **TESTNET RUN PENDING.** This table is written by `node scripts/readme-evidence.ts` from the Aevum testnet deployment. Do not submit while this notice is here.
<!-- /gen -->

What the run shows, in three steps:

1. Setup: the employer runs a 48-month payroll under its ECDSA key. The agent pays month 0. The employer commits to the hash of a new ML-DSA-65 key.
2. Race: a stand-in that holds a copy of the same ECDSA key (what Q-Day would give an attacker) commits its own ML-DSA-65 key, tries to register it, and tries to redirect a payee. The older commit wins.
3. Hybrid: the employer's registration (submitted by a relayer, not the exposed account) carries an ML-DSA-65 proof of possession and turns the hybrid policy on in the same transaction. From then on ECDSA alone can neither redirect money nor pause pay; the employer's own change goes through with both signatures. The agent pays every month throughout.

<!-- gen:run -->
> **TESTNET RUN PENDING.** The step table (actor, result, gas, transaction link) is written here from the testnet result file.
<!-- /gen -->

Checked by the script at the end of the run:

<!-- gen:checks -->
> **TESTNET RUN PENDING.** The end-of-run checks (months paid, balance moved only by pay, refusals) are written here from the testnet result file.
<!-- /gen -->

Tests (`forge test`, `node --test test/sdk-vector.test.ts`, CI on every push):

<!-- gen:tests -->
> **TESTNET RUN PENDING.** Test counts are written here from `dashboard/data/tests.json` by the same generator (local run on 2026-12-09: 46 of 46 Foundry tests pass).
<!-- /gen -->

## The problem

Payroll and vesting run for years under one admin key. That key can add a payee, change where a contractor is paid, or claw funds back. On an EVM chain the admin's public key is visible from its first signed transaction. QDay's own framing: "shelf life is better read as how long a key must stay unforgeable. For an address whose public key is already visible, that is as long as funds sit there". NIST IR 8547 (initial public draft, November 2024, Table 2) disallows ECDSA at 128-bit security after 2035. Nobody knows the date a key breaks, so a key that controls years of pay has to hold for all of those years, and the move has to start while the key is still safe.

QDay's roadmap already describes the way out: "existing accounts register an ML-DSA credential, optionally enable a hybrid policy, and can later upgrade to a PQC-native account", with the goal "Existing users can progressively adopt PQC without requiring disruptive asset migration." Two things are left open for a payroll that is running:

- Pay must not stop while the admin key changes.
- Registration is a race. If someone derives the ECDSA key first, they can register their own ML-DSA credential and own the account. ECDSA cannot tell the owner from the attacker, because both sign with the same key.

## What Unbroken Payroll does

- Migration list (`scripts/exposure.ts`): for each payroll vault, whether the admin key has signed before, what it still controls (tUSD8 held, still owed, months left), whether a commit exists, and what signature a payee change needs right now. Vaults with an exposed key and no commit are flagged.
- Commit first, then register: the employer commits to the hash of its new ML-DSA-65 key. A commit can be registered only after a time lock and within a reveal window, only with an ML-DSA-65 signature by the committed key over a digest bound to that commit, and only if no older commit of the same account is still live. The earliest commit wins. Anyone may submit the registration, so the owner does not depend on landing a transaction from its exposed account, and the hybrid policy is on from that transaction: there is no moment where a credential exists while ECDSA alone still rules.
- Graded admin actions (`PayrollVault.act`): what signature an action needs depends on the migration state. While a commit waits, ECDSA-only changes to where money goes are queued for longer than a commit can live and die at registration. After registration every admin action, pause included, needs ECDSA and ML-DSA-65 together (`actHybrid`). Both halves are signatures over one digest with a deadline, so anyone may submit them: the holder of the old key can neither censor the owner nor keep a signed action and land it much later.
- Payroll that never stops: the agent pays with a session key that is capped per month and expires. Migration does not touch sessions, schedules or the vault balance.

## How it works

```mermaid
flowchart LR
  E["Employer<br/>ECDSA admin key<br/>+ ML-DSA-65 key"] -- "commit, then register<br/>(anyone may submit)" --> MA["MigrationAuthority"]
  MA -- "staticcall pk‖sig‖digest" --> V["ML-DSA-65 verifier<br/>eth-act/ml-dsa-fv v3"]
  E -- "act(action, pk, sig)" --> PV["PayrollVault"]
  PV -- "modeOf, verifyHybrid" --> MA
  AG["Payroll agent<br/>session key"] -- "pay(ids)" --> PV
  PV -- "tUSD8 transfer" --> P["Contractors"]
```

- `src/MigrationAuthority.sol`: commits, time lock, earliest-commit rule, registration with proof of possession that also turns the hybrid policy on, rotation (old and new key both sign), revocation (hybrid-signed; it places the owner's next commit in the same transaction, so a revoke never reopens the race, and the account stays frozen until that commit registers), and `verifyHybrid` for vaults. Each hybrid signature covers chain id, the authority, the calling vault, the account, the action hash and a nonce, so it works once and only on the vault it was made for.
- `src/PayrollVault.sol`: schedules, agent sessions with a cap per month and an expiry, graded admin actions (`act` for ECDSA alone, `actHybrid` for both signatures), the queue for ECDSA-only changes while a commit waits (each entry also expires one time lock after it matures).
- ML-DSA-65 verification runs in an external contract: the eth-act/ml-dsa-fv v3 bytecode, unmodified (Apache-2.0, see `NOTICE`), deployed with CREATE2 under our own salt. `scripts/deploy.ts` checks the deployed runtime against `verifier/mldsa65_v3_runtime.hex` byte for byte. Calldata is public key (1952 bytes), signature (3309 bytes) and message, with the empty context string of FIPS 204.
- Keys: the ML-DSA-65 key comes from an 18-word mnemonic, derived the same way as QDay's Go SDK (`pqc/mnemonic.go`). `test/sdk-vector.test.ts` reproduces the SDK's published test vector. Signing uses `@noble/post-quantum`.

### What each action needs

| Action | No commit | Commit waiting | Registered (hybrid) | Revoked, next commit waiting |
|---|---|---|---|---|
| Pay a due month | agent session key | agent session key | agent session key | agent session key |
| Issue or revoke a session, pause, unpause, cancel a queued change | ECDSA, at once | ECDSA, at once | ECDSA + ML-DSA-65 | refused |
| Add a schedule, change a payee, amount or length, claw back, set treasury | ECDSA, at once | ECDSA is queued one second longer than a commit can live and dies at registration | ECDSA + ML-DSA-65 | refused |
| Register the committed key | | anyone submits, with the ML-DSA-65 proof | | anyone submits, with the ML-DSA-65 proof |
| Rotate the credential | | | old and new key | |
| Revoke the credential | | | hybrid, with the next commit | |

Operating actions cannot send money anywhere new, so before registration they stay ECDSA-only; that keeps pay running while a commit waits.

### Mapping to QDay's PQC roadmap

| QDay roadmap (planned API) | Unbroken Payroll |
|---|---|
| `registerPQCCredential()` | `registerPQCCredential(account, index, publicKey, salt, proofSig)` after `commitPQCCredential(commitment)`; anyone may submit |
| `setAccountPolicy()` | folded into registration: the policy is hybrid from the registering transaction and cannot go back |
| `rotatePQCCredential()` | `rotatePQCCredential(account, hybrid, newPk, newSig)`: old key in the hybrid bundle, new key signs the same digest |
| `revokePQCCredential()` | `revokePQCCredential(account, hybrid, nextCommitment)`, frozen until the next commit registers |
| `upgradeToPQCAccount()` | not built; needs QDay's native PQ accounts |
| ML-DSA-65 precompile (not live on Aevum yet) | external verifier contract with the same input layout |

The wiki pages place hybrid keys, rotation and migration in different phases (the PQ architecture page and the PQC roadmap page disagree), and the precompile addresses are not published, so Unbroken Payroll uses its own verifier contract and the planned function names.

## Demo clock

Waiting 30 days does not fit a demo, so the testnet deployment uses a demo clock. The contracts take these values in the constructor; production values are tested with real time in `test/Timeline48.t.sol`.

| Value | Production | Demo deployment |
|---|---|---|
| Pay period | 30 days | 60 s |
| Time lock after a commit | 30 days | 60 s |
| Reveal window after the lock | 30 days | 60 s |
| ECDSA-only route change wait | 60 days and 1 s | 121 s |
| Schedule | 48 months | 48 periods |

## Run it

Requirements: Node 24, Foundry.

```bash
npm ci
forge build && node scripts/check-shanghai.ts    # Aevum runs Shanghai; fails on Cancun opcodes
forge test                                       # needs node for the signing helper (FFI)
node --test test/sdk-vector.test.ts

# rehearsal on a local copy of Aevum
anvil --fork-url https://rpc-test.qday.info --port 8661 --chain-id 440050 --hardfork shanghai --block-time 1
node scripts/deploy.ts fork && node scripts/demo.ts fork && node scripts/exposure.ts fork

# Aevum testnet: keys are created outside the repository (TENURE_KEYS, default D:\aevum-tenure-keys)
node scripts/keys.ts init testnet        # prints addresses only; fund the funder from faucet.qday.info
node scripts/deploy.ts testnet && node scripts/demo.ts testnet && node scripts/exposure.ts testnet
node scripts/site-data.ts && node scripts/readme-evidence.ts
```

The screens in `dashboard/` read `dashboard/data/` and need no build: serve the repository root and open `/dashboard/`.

## Limits

- A commit protects only if it exists before the ECDSA key is broken. Vaults without a commit are flagged in the migration list.
- If the employer misses its own reveal window, a later commit can register (`test_limit_ownerMissesRevealWindow`).
- While a commit waits, whoever holds the ECDSA key can pause pay, issue a session or cancel a queued change; the owner can undo the first two at once, and none of them sends money anywhere new. A session issued then survives registration until the owner revokes it with both signatures.
- A pause or a session change slipped in just before registration stays until the owner undoes it with both signatures (any relayer can submit them). After registration the old key alone cannot pause, move money or touch sessions.
- The ECDSA half of a hybrid action is a classical signature checked by the contract; after Q-Day it adds nothing, and the protection is the ML-DSA-65 half. Native PQ accounts on Aevum are on QDay's roadmap.
- While frozen (after a revoke, until the next commit registers) every admin action is refused, including session renewal; issue sessions that cover that window before revoking.
- Losing the ML-DSA-65 key after registration locks every admin action; pay continues until the session expires. Keep the 18-word phrase like any wallet seed.
- The verifier bytecode contains two MCOPY instructions (Cancun) in a branch our inputs never reach: `test/VerifierShanghai.t.sol` runs random valid and tampered vectors with 32-byte messages under Shanghai rules and all give the right answer. If that branch ever ran on Aevum, the call would fail and the signature would count as invalid.
- One hybrid check costs about 3.9M gas on Aevum without a precompile.
- The contracts have not been audited. Two independent reviews on 12-07, before the testnet deployment, found two high-severity paths around revocation and an ECDSA-only window after registration (first review), then a way to stall pay by censoring the owner's transactions and a captured-revoke path (second review). The design above closes them, and each finding is a regression test (`test/Attacks.t.sol`, A17 to A27).

## Built with an AI coding tool

The code, tests and documentation drafts were written with Claude Code (Anthropic's AI coding tool) as a pair programmer. The design decisions (the commit race rule, the signature grade for each action, what to leave out), the review of every change, and the approval of each testnet deployment and of this submission were made by the author.

## License

MIT for this repository. The verifier bytecode in `verifier/` is Apache-2.0 from eth-act/ml-dsa-fv; see `NOTICE`.
