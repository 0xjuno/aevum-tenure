# Unbroken Payroll

Unbroken Payroll moves the admin key of a payroll that is already running from ECDSA to a hybrid ECDSA and ML-DSA-65 policy on QDay Aevum. Contractors keep getting paid every month while it happens, and the vault's tUSD8 never moves.

Track: Payroll and Vesting. Target: QDay Aevum testnet, chain 44005.

## For judges

<!-- rehearsal -->
> **Rehearsal data, not a testnet run.** The faucet needs the receiving address to hold ETH or a stablecoin on Ethereum mainnet, which our deploy key did not get before the deadline. Every table below comes from one run on a local copy of Aevum (anvil fork of rpc-test.qday.info, chain id 440050, real tUSD8 contract, real eth-act ML-DSA-65 verifier bytecode). Hashes are from that copy, so there are no explorer links. Run it has the commands to reproduce it.
<!-- /rehearsal -->

- Demo video: [VIDEO_URL]
- Live screens: https://0xjuno.github.io/aevum-tenure/dashboard/

One command, `node scripts/demo.ts fork` (`testnet` once funded), produced every number below; nothing is typed by hand.

Contracts in the rehearsal run. Their source is this repository at the tag `submission-12-11` (the explorer's source verification is not live yet, per the QDay starter kit README).

<!-- gen:contracts -->
| Contract | Address | Deploy tx | Note |
|---|---|---|---|
| ML-DSA-65 verifier | `0x282141E5…bdb23f` | already deployed at this CREATE2 address | eth-act/ml-dsa-fv v3, unmodified, 23422 bytes; runtime equals `verifier/mldsa65_v3_runtime.hex` |
| MigrationAuthority | `0x610178da…9ad788` | `0x5c55aa55…b095cc` | time lock 60 s, reveal window 60 s (demo clock) |
| PayrollVault A | `0xb7f8bc63…f84f5e` | `0x0ee08304…d65da6` | the employer that migrates, funded 0.90 tUSD8 for the first 10 of 48 scheduled months (test amounts, faucet tUSD8) |
| PayrollVault B | `0xa51c1fc2…ed91c0` | `0x832083b2…a0e5bb` | an employer with no commit, funded 0.10 tUSD8 for the first 10 of 48 scheduled months (test amounts, faucet tUSD8) |
| tUSD8 | `0x45656983…233483` | | QDay test stablecoin |
<!-- /gen -->

What the run shows, in three steps:

1. Setup: the employer runs a 48-month payroll under its ECDSA key. The agent pays month 0. The employer commits to the hash of a new ML-DSA-65 key.
2. Race: a stand-in that holds a copy of the same ECDSA key (what Q-Day would give an attacker) commits its own ML-DSA-65 key, tries to register it, and tries to redirect a payee. The older commit wins.
3. Hybrid: the employer's registration (submitted by a relayer, not the exposed account) carries an ML-DSA-65 proof of possession and turns the hybrid policy on in the same transaction. From then on ECDSA alone can neither redirect money nor pause pay; the employer's own change goes through with both signatures. The agent pays every month throughout.

<!-- gen:run -->
| Step | Time | Actor | What | Result | Gas | Tx |
|---|---|---|---|---|---|---|
| Setup | -55 s | employer | schedule 0 added (ECDSA) | ScheduleAdded | 175,797 | `0x58b5cb10…3da9a3` |
| Setup | -54 s | employer | schedule 1 added (ECDSA) | ScheduleAdded | 141,597 | `0x72665223…0537c4` |
| Setup | -53 s | employer | schedule 2 added (ECDSA) | ScheduleAdded | 141,597 | `0xee5ce265…069628` |
| Setup | -52 s | employer | agent session issued (ECDSA) | SessionIssued | 113,922 | `0xfd151cdc…0bce20` |
| Setup | -51 s | ownerB | vault B schedule added (ECDSA, no commit) | ScheduleAdded | 175,797 | `0x56735e3b…067126` |
| Setup | -50 s | ownerB | vault B agent session (ECDSA) | SessionIssued | 113,910 | `0x0405e94b…4dc20a` |
| Setup | -4 s | agent | agent pays month 0 (3 transfers) | Paid, Paid, Paid | 168,071 | `0xc37c45f1…e5198a` |
| Setup | -2 s | agent | agent pays vault B month 0 | Paid | 106,295 | `0x6c40d3fb…4f8a33` |
| Setup | +0 s | employer | employer commits to ML-DSA-65 credential | CredentialCommitted | 96,360 | `0xab11d4fd…f96c0a` |
| Race | +6 s | standin | stand-in (same ECDSA key) commits its own credential | CredentialCommitted | 81,821 | `0x1998f0ea…36589f` |
| Race | +7 s | standin | stand-in tries to register at once | refused: `TimelockActive(1796777183)` | 234,780 | `0x73c15de3…134ffe` |
| Race | +8 s | standin | stand-in changes payee 0 with ECDSA alone | ActionQueued | 92,171 | `0xd71bf4f1…6f0ffb` |
| Race | +56 s | agent | agent pays month 1 (commit pending) | Paid, Paid, Paid | 133,871 | `0xee7c2f02…6bc732` |
| Race | +57 s | agent | agent pays vault B month 1 | Paid | 89,195 | `0x5fb3e3f4…93c670` |
| Race | +68 s | standin | stand-in tries again after its own time lock | refused: `EarlierCommitPending(0)` | 234,780 | `0x895ec9bd…0bb787` |
| Race | +69 s | relayer | employer's registration, sent by a relayer (earliest commit, ML-DSA-65 proof; hybrid on) | CredentialRegistered, CommitVoided | 3,900,596 | `0xc25b3e35…7ade3f` |
| Hybrid on | +70 s | relayer | employer moves contractor 3 to a new address (ECDSA + ML-DSA-65, relayed) | HybridVerified, PayeeChanged | 3,895,549 | `0xfa8a2319…3ade28` |
| Hybrid on | +71 s | standin | stand-in changes payee 0 with ECDSA alone again | refused: `HybridRequired()` | 29,055 | `0xe657c1ac…652476` |
| Hybrid on | +72 s | standin | stand-in tries to pause payroll with ECDSA alone | refused: `HybridRequired()` | 28,815 | `0xf06872ca…ff3d37` |
| Hybrid on | +116 s | agent | agent pays month 2 (hybrid on) | Paid, Paid, Paid | 150,971 | `0x6b98719a…c48ef4` |
| Hybrid on | +117 s | agent | agent pays vault B month 2 | Paid | 89,195 | `0x5a5b396f…56c58b` |
| Hybrid on | +131 s | standin | stand-in executes its queued payee change | QueuedVoided | 43,634 | `0xdb42b3c1…bf62ac` |
| Hybrid on | +176 s | agent | agent pays month 3 | Paid, Paid, Paid | 133,871 | `0x2ea34aeb…068b9e` |
| Hybrid on | +177 s | agent | agent pays vault B month 3 | Paid | 89,195 | `0x4c18e6f7…b800fc` |
<!-- /gen -->

Checked by the script at the end of the run:

<!-- gen:checks -->
- Months paid on time: 4 (12 transfers to 3 contractors).
- Vault A balance 0.90 to 0.54 tUSD8, down by exactly the 0.36 paid (checked).
- tUSD8 transfers inside migration and stand-in transactions: 0.
- Payee 1 address unchanged: yes. Final mode of the employer: HYBRID.
- Refused or voided as intended: TimelockActive(1796777183), ActionQueued, EarlierCommitPending(0), HybridRequired(), HybridRequired(), QueuedVoided.
<!-- /gen -->

Tests (`forge test`, `node --test test/sdk-vector.test.ts`, CI on every push):

<!-- gen:tests -->
- 46 of 46 Foundry tests pass, 27 of them attacks run against the real verifier bytecode with real ML-DSA-65 signatures.
- 1,000 fuzzed orderings of the commit race: the owner's key always wins, the payee never changes, every month is paid once.
- 48 monthly payments at production values (30-day month and time lock) pass on a local copy of Aevum with the real tUSD8.
- 2 checks that our key derivation matches QDay's Go SDK test vector byte for byte.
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

Waiting 30 days does not fit a demo, so the demo deployment uses a demo clock. The contracts take these values in the constructor; production values are tested with real time in `test/Timeline48.t.sol`.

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
- The contracts have not been audited. Two review passes on 12-07 by a second AI agent working from a clean copy of the repository, before this submission, found two high-severity paths around revocation and an ECDSA-only window after registration (first review), then a way to stall pay by censoring the owner's transactions and a captured-revoke path (second review). The design above closes them, and each finding is a regression test (`test/Attacks.t.sol`, A17 to A27).

## Built with an AI coding tool

The code, tests and documentation drafts were written with Claude Code (Anthropic's AI coding tool) as a pair programmer. The design decisions (the commit race rule, the signature grade for each action, what to leave out), the review of every change, and the approval of each deployment and of this submission were made by the author.

## License

MIT for this repository. The verifier bytecode in `verifier/` is Apache-2.0 from eth-act/ml-dsa-fv; see `NOTICE`.
