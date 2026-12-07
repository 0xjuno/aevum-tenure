# Tenure

Tenure moves the admin key of a payroll that is already running from ECDSA to a hybrid ECDSA and ML-DSA-65 policy on QDay Aevum. Contractors keep getting paid every month while it happens, and the vault's tUSD8 never moves.

Track: Payroll and Vesting. Network: QDay Aevum testnet, chain 44005.

## For judges

Every number below is read from the result file of one run (`results/`), not typed by hand. The run is one command: `node scripts/demo.ts testnet`.

Contracts on Aevum testnet. The explorer's source verification is not working yet (QDay starter kit README), so the source for these addresses is this repository at the commit tagged for the submission.

<!-- gen:contracts -->
<!-- /gen -->

What the run shows, in three steps:

1. Setup: the employer runs a 48-month payroll under its ECDSA key. The agent pays month 0. The employer commits to the hash of a new ML-DSA-65 key.
2. Race: a stand-in that holds a copy of the same ECDSA key (what Q-Day would give an attacker) commits its own ML-DSA-65 key, tries to register it, and tries to redirect a payee. The older commit wins.
3. Hybrid on: the employer registers with an ML-DSA-65 proof of possession and turns on the hybrid policy. ECDSA alone can no longer redirect money. Payroll never pauses.

<!-- gen:run -->
<!-- /gen -->

Checked by the script at the end of the run:

<!-- gen:checks -->
<!-- /gen -->

Tests (`forge test`, `node --test test/sdk-vector.test.ts`, CI on every push):

<!-- gen:tests -->
<!-- /gen -->

## The problem

Payroll and vesting run for years under one admin key. That key can add a payee, change where a contractor is paid, or claw funds back. On an EVM chain the admin's public key is visible from its first signed transaction. QDay's own framing: "shelf life is better read as how long a key must stay unforgeable. For an address whose public key is already visible, that is as long as funds sit there". NIST IR 8547 (initial public draft, November 2024, Table 2) disallows ECDSA at 128-bit security after 2035. Nobody knows the date a key breaks, so a key that controls years of pay has to hold for all of those years, and the move has to start while the key is still safe.

QDay's roadmap already describes the way out: "existing accounts register an ML-DSA credential, optionally enable a hybrid policy, and can later upgrade to a PQC-native account", with the goal "Existing users can progressively adopt PQC without requiring disruptive asset migration." Two things are left open for a payroll that is running:

- Pay must not stop while the admin key changes.
- Registration is a race. If someone derives the ECDSA key first, they can register their own ML-DSA credential and own the account. ECDSA cannot tell the owner from the attacker, because both sign with the same key.

## What Tenure does

- Migration list (`scripts/exposure.ts`): for each payroll vault, whether the admin key has signed before, what it still controls (tUSD8 held, still owed, months left), whether a commit exists, and what signature a payee change needs right now. Vaults with an exposed key and no commit are flagged.
- Commit first, then register: the employer commits to the hash of its new ML-DSA-65 key. A commit can be registered only after a time lock and within a reveal window, only with an ML-DSA-65 signature by the committed key, and only if no older commit of the same account is still live. The earliest commit wins.
- Graded admin actions (`PayrollVault.act`): what signature an action needs depends on the migration state. While a commit waits, ECDSA-only changes to where money goes are queued for a full commit life and die if the employer registers. After the hybrid policy is on, they need ECDSA and ML-DSA-65 together.
- Payroll that never stops: the agent pays with a session key that is capped per month and expires. Migration does not touch sessions, schedules or the vault balance.

## How it works

```mermaid
flowchart LR
  E["Employer<br/>ECDSA admin key<br/>+ ML-DSA-65 key"] -- "commit, register,<br/>setAccountPolicy" --> MA["MigrationAuthority"]
  MA -- "staticcall pk‖sig‖digest" --> V["ML-DSA-65 verifier<br/>eth-act/ml-dsa-fv v3"]
  E -- "act(action, pk, sig)" --> PV["PayrollVault"]
  PV -- "modeOf, verifyHybrid" --> MA
  AG["Payroll agent<br/>session key"] -- "pay(ids)" --> PV
  PV -- "tUSD8 transfer" --> P["Contractors"]
```

- `src/MigrationAuthority.sol`: commits, time lock, earliest-commit rule, registration with proof of possession, one-way hybrid policy, rotation (old and new key both sign), revocation (the account freezes until a new credential goes through commit and registration again), and `verifyHybrid` for vaults. Each hybrid signature covers chain id, the authority, the calling vault, the account, the action hash and a nonce, so it works once and only on the vault it was made for.
- `src/PayrollVault.sol`: schedules, agent sessions with a cap per month and an expiry, graded admin actions, the queue for ECDSA-only changes while a commit waits.
- ML-DSA-65 verification runs in an external contract: the eth-act/ml-dsa-fv v3 bytecode, unmodified (Apache-2.0, see `NOTICE`), deployed with CREATE2 under our own salt. `scripts/deploy.ts` checks the deployed runtime against `verifier/mldsa65_v3_runtime.hex` byte for byte. Calldata is public key (1952 bytes), signature (3309 bytes) and message, with the empty context string of FIPS 204.
- Keys: the ML-DSA-65 key comes from an 18-word mnemonic, derived the same way as QDay's Go SDK (`pqc/mnemonic.go`). `test/sdk-vector.test.ts` reproduces the SDK's published test vector. Signing uses `@noble/post-quantum`.

### What each action needs

| Action | No commit | Commit waiting or credential registered | Hybrid policy on |
|---|---|---|---|
| Pay a due month | agent session key | agent session key | agent session key |
| Issue a session, unpause | ECDSA, at once | ECDSA, at once | ECDSA + ML-DSA-65 |
| Add a schedule, change a payee, amount or length, claw back, set treasury | ECDSA, at once | ECDSA is queued for time lock plus reveal window and dies on registration; ECDSA + ML-DSA-65 at once | ECDSA + ML-DSA-65 |
| Pause, revoke a session | ECDSA | ECDSA | ECDSA |
| Rotate or revoke the credential | | | old and new key, hybrid |

Issuing a session and unpausing cannot send money anywhere new, so they stay ECDSA-only before migration; that is what keeps pay running while a commit waits.

### Mapping to QDay's PQC roadmap

| QDay roadmap (planned API) | Tenure |
|---|---|
| `registerPQCCredential()` | `registerPQCCredential(index, publicKey, salt, proofSig)` after `commitPQCCredential(commitment)` |
| `setAccountPolicy()` | `setAccountPolicy(HYBRID, publicKey, sig)`, one way |
| `rotatePQCCredential()` | `rotatePQCCredential(oldPk, oldSig, newPk, newSig)` |
| `revokePQCCredential()` | `revokePQCCredential(publicKey, sig)`, freezes money-route changes |
| `upgradeToPQCAccount()` | not built; needs QDay's native PQ accounts |
| ML-DSA-65 precompile (not live on Aevum yet) | external verifier contract with the same input layout |

The wiki pages place hybrid keys, rotation and migration in different phases (the PQ architecture page and the PQC roadmap page disagree), and the precompile addresses are not published, so Tenure uses its own verifier contract and the planned function names.

## Demo clock

Waiting 30 days does not fit a demo, so the testnet deployment uses a demo clock. The contracts take these values in the constructor; production values are tested with real time in `test/Timeline48.t.sol`.

| Value | Production | Demo deployment |
|---|---|---|
| Pay period | 30 days | 60 s |
| Time lock after a commit | 30 days | 60 s |
| Reveal window after the lock | 30 days | 60 s |
| ECDSA-only route change wait | 60 days | 120 s |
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
- Whoever holds the ECDSA key can still pause payroll or revoke a session, also after migration. It cannot move money. Unpausing needs the hybrid signature.
- The employer's transactions are still ECDSA-signed; the ML-DSA-65 signature travels in calldata and is checked by the contract. Native PQ accounts on Aevum are on QDay's roadmap.
- One hybrid check costs about 3.9M gas on Aevum without a precompile.
- The contracts have not been audited.

## Built with an AI coding tool

The code, tests and documentation drafts were written with Claude Code (Anthropic's AI coding tool) as a pair programmer. The design decisions (the commit race rule, the signature grade for each action, what to leave out), the review of every change, and the approval of each testnet deployment and of this submission were made by the author.

## License

MIT for this repository. The verifier bytecode in `verifier/` is Apache-2.0 from eth-act/ml-dsa-fv; see `NOTICE`.
