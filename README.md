# Unbroken Payroll

Unbroken Payroll moves the admin key of a payroll that is already running from ECDSA to a hybrid ECDSA and ML-DSA-65 policy on QDay Aevum. Contractors keep getting paid every month while it happens, and the vault's tUSD8 never moves. A new vault can start life with a post-quantum spending key; a payroll that already runs under an ECDSA key cannot, so Unbroken Payroll closes the registration race at the moment that key changes and keeps pay flowing while it does.

Track: Payroll and Vesting. Network: QDay Aevum testnet, chain 44005.

## For judges

- Demo video: https://github.com/0xjuno/aevum-tenure/releases/download/submission-12-11/unbroken-payroll-demo.mp4
- Live screens: https://0xjuno.github.io/aevum-tenure/dashboard/

The run tables below come from one command, `node scripts/demo.ts testnet`, read from its result file in `results/`; the test counts come from `forge test`. Nothing is typed by hand, and every hash links to explorer-test.qday.info.

Contracts on the Aevum testnet. Their source is this repository at the tag `submission-12-11` (the explorer's source verification is not live yet, per the QDay starter kit README).

<!-- gen:contracts -->
| Contract | Address | Deploy tx | Note |
|---|---|---|---|
| ML-DSA-65 verifier | [`0x282141E5…bdb23f`](https://explorer-test.qday.info/address/0x282141E531C4C627A08AFFacD0A22fd25Abdb23f) | [`0xc22a748d…b77ba9`](https://explorer-test.qday.info/tx/0xc22a748dc6941ac3c04047ea22b5c02941afcb948424918b5b97f172fbb77ba9) | eth-act/ml-dsa-fv v3, unmodified, 23422 bytes; runtime equals `verifier/mldsa65_v3_runtime.hex` |
| MigrationAuthority | [`0x2d3e6b5f…09710b`](https://explorer-test.qday.info/address/0x2d3e6b5fbae76bbf7a3143da0008675cfb09710b) | [`0xd5bf84d9…6b5a35`](https://explorer-test.qday.info/tx/0xd5bf84d9e90402b4f160e2eeb96f334e9d2ab4e2259ae9afc4e9035fae6b5a35) | time lock 60 s, reveal window 60 s (demo clock) |
| PayrollVault A | [`0x11376796…47964c`](https://explorer-test.qday.info/address/0x11376796505fc0a1fba5b7eb821fde9c5a47964c) | [`0x905f67b3…53e00b`](https://explorer-test.qday.info/tx/0x905f67b3bdf8dea0da8eb4adaaaebdd2ec9b9086eb0b87a16a8f4a06fa53e00b) | the employer that migrates, funded 0.90 tUSD8 for the first 10 of 48 scheduled months (test amounts, faucet tUSD8) |
| PayrollVault B | [`0xbea99e40…39427c`](https://explorer-test.qday.info/address/0xbea99e40aad93ee12986c117bea72a512d39427c) | [`0x41448c62…e8a0ca`](https://explorer-test.qday.info/tx/0x41448c62590b28ee9017d136d24dc008cae5eaf5889cd00be4c2ce76b9e8a0ca) | an employer with no commit, funded 0.10 tUSD8 for the first 10 of 48 scheduled months (test amounts, faucet tUSD8) |
| tUSD8 | [`0x45656983…233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) | | QDay test stablecoin |
<!-- /gen -->

What the run shows, in three steps:

1. Setup: the employer runs a 48-month payroll under its ECDSA key. The agent pays month 0. The employer commits to the hash of a new ML-DSA-65 key.
2. Race: a stand-in that holds a copy of the same ECDSA key (what Q-Day would give an attacker) commits its own ML-DSA-65 key, tries to register it, and tries to redirect a payee. The older commit wins.
3. Hybrid: the employer's registration (submitted by a relayer, not the exposed account) carries an ML-DSA-65 proof of possession and turns the hybrid policy on in the same transaction. From then on ECDSA alone can neither redirect money nor pause pay; the employer's own change goes through with both signatures. The agent pays every month throughout.

<!-- gen:run -->
| Step | Time | Actor | What | Result | Gas | Tx |
|---|---|---|---|---|---|---|
| Setup | -46 s | employer | schedule 0 added (ECDSA) | ScheduleAdded | 175,797 | [`0xf30dd8d4…5577d5`](https://explorer-test.qday.info/tx/0xf30dd8d4848123c4a7874aba1d21df3dd07d0901a60c155f1b4e3fbc805577d5) |
| Setup | -41 s | employer | schedule 1 added (ECDSA) | ScheduleAdded | 141,585 | [`0x6f0d53a8…0d65c5`](https://explorer-test.qday.info/tx/0x6f0d53a833990cae79935f29a2fe24ebc2858e26ecd8fde42b4b090ddd0d65c5) |
| Setup | -38 s | employer | schedule 2 added (ECDSA) | ScheduleAdded | 141,597 | [`0x7413d459…8e0fc9`](https://explorer-test.qday.info/tx/0x7413d45987ac73730dc48a8b9d367813d849c8d87aeb515f2580041f388e0fc9) |
| Setup | -34 s | employer | agent session issued (ECDSA) | SessionIssued | 113,934 | [`0x50684f98…ff430c`](https://explorer-test.qday.info/tx/0x50684f98afd637a787a6dda5a20433db5a087c8b23362a47a37638113aff430c) |
| Setup | -31 s | ownerB | vault B schedule added (ECDSA, no commit) | ScheduleAdded | 175,797 | [`0xf832c7c6…c7521f`](https://explorer-test.qday.info/tx/0xf832c7c688c88615fb496e3a1a7a7376c3448d06876bca94f3ed9017bac7521f) |
| Setup | -28 s | ownerB | vault B agent session (ECDSA) | SessionIssued | 113,922 | [`0x305dcad2…dfce24`](https://explorer-test.qday.info/tx/0x305dcad2a1e8cf5d6e10763a823a228433dc7d800f61f6ce0e1203dfc4dfce24) |
| Setup | -9 s | agent | agent pays month 0 (3 transfers) | Paid, Paid, Paid | 185,171 | [`0x19606cb9…d57952`](https://explorer-test.qday.info/tx/0x19606cb96f187b40d29ddbe0096e6fe6b6815de666f65409f25b28ebefd57952) |
| Setup | -4 s | agent | agent pays vault B month 0 | Paid | 106,295 | [`0x95f0325e…c29c3a`](https://explorer-test.qday.info/tx/0x95f0325e97e8267003b40a4f2d9bd955d374cb4f24a7f0bc684403d1d0c29c3a) |
| Setup | +0 s | employer | employer commits to ML-DSA-65 credential | CredentialCommitted | 96,360 | [`0x73401b03…f72244`](https://explorer-test.qday.info/tx/0x73401b03bd669579d62a157a02c5dfb86de42a4e297dd5dc065af76a6ef72244) |
| Race | +9 s | standin | stand-in (same ECDSA key) commits its own credential | CredentialCommitted | 81,821 | [`0x703d61e6…56be53`](https://explorer-test.qday.info/tx/0x703d61e6eeb0ae45416a7716a0bbda33ffd078ac2c07c5ab4cee0f8c0556be53) |
| Race | +13 s | standin | stand-in tries to register at once | refused: `TimelockActive(1796960972)` | 119,822 | [`0x49dd3e53…6a8aad`](https://explorer-test.qday.info/tx/0x49dd3e53034d0877fce1e1feed3430bf34cd9614c9ae2166bbbf78d5fd6a8aad) |
| Race | +17 s | standin | stand-in changes payee 0 with ECDSA alone | ActionQueued | 92,171 | [`0xa277fd0f…5b8c97`](https://explorer-test.qday.info/tx/0xa277fd0f4921fcac1308e8452ec96ce3f907e14fd756f4807b509efe015b8c97) |
| Race | +50 s | agent | agent pays month 1 (commit pending) | Paid, Paid, Paid | 133,871 | [`0xe306205e…f371bf`](https://explorer-test.qday.info/tx/0xe306205e68050ab9c456a1bba999673e896e11f0584396f28f69e70ffcf371bf) |
| Race | +54 s | agent | agent pays vault B month 1 | Paid | 89,195 | [`0xf16f5b9c…a8988b`](https://explorer-test.qday.info/tx/0xf16f5b9c652c8aeb372d35e5fb2c8039080775c68a9ae4692d20031192a8988b) |
| Race | +72 s | standin | stand-in tries again after its own time lock | refused: `EarlierCommitPending(0)` | 122,703 | [`0x2e68641e…2fe32a`](https://explorer-test.qday.info/tx/0x2e68641e23d2dc790984dce21a1f6b3e4ec33b61527b9cdec422afe3712fe32a) |
| Race | +77 s | relayer | employer's registration, sent by a relayer (earliest commit, ML-DSA-65 proof; hybrid on) | CredentialRegistered, CommitVoided | 3,853,053 | [`0x21cf743b…f5cb05`](https://explorer-test.qday.info/tx/0x21cf743b44c80092a221779ac9774a8e37ab698ef8ebdfa8d47697f2e1f5cb05) |
| Hybrid on | +81 s | relayer | employer moves contractor 3 to a new address (ECDSA + ML-DSA-65, relayed) | HybridVerified, PayeeChanged | 3,846,065 | [`0x72c9d234…057ec4`](https://explorer-test.qday.info/tx/0x72c9d234f3cf721f39dc7d22bfaebc03820f5b5d6bc7ad4bf3adf525e0057ec4) |
| Hybrid on | +84 s | standin | stand-in changes payee 0 with ECDSA alone again | refused: `HybridRequired()` | 29,055 | [`0x81034dea…6972e4`](https://explorer-test.qday.info/tx/0x81034dea393684da4e4ce7ba83bfb64f90f9f7e3afa81f13810771af656972e4) |
| Hybrid on | +87 s | standin | stand-in tries to pause payroll with ECDSA alone | refused: `HybridRequired()` | 28,815 | [`0xcefc3174…6c6b96`](https://explorer-test.qday.info/tx/0xcefc3174dd471fa1270bb7910a783e8633481b3e9c4d48035455895c616c6b96) |
| Hybrid on | +112 s | agent | agent pays month 2 (hybrid on) | Paid, Paid, Paid | 150,971 | [`0xc5e46673…35e33c`](https://explorer-test.qday.info/tx/0xc5e466737d80255c105cffb80129a6deaa3721f970ce58fa2cfb3f64b135e33c) |
| Hybrid on | +116 s | agent | agent pays vault B month 2 | Paid | 89,195 | [`0x0400518c…33a68d`](https://explorer-test.qday.info/tx/0x0400518c49a042ea13aa1bea5913d18de5314e1ab2cb6b0b819df9c93233a68d) |
| Hybrid on | +142 s | standin | stand-in executes its queued payee change | QueuedVoided | 43,634 | [`0x7756676f…4db996`](https://explorer-test.qday.info/tx/0x7756676f86de845c4aac4d59d799147cd98a8dfad22137fb2a48e822c74db996) |
| Hybrid on | +172 s | agent | agent pays month 3 | Paid, Paid, Paid | 133,871 | [`0x4baacb41…495d52`](https://explorer-test.qday.info/tx/0x4baacb41a76209b08359d11ef39fd06f865c816cbded5655ad8bf36ed7495d52) |
| Hybrid on | +176 s | agent | agent pays vault B month 3 | Paid | 89,195 | [`0x5a036622…de8688`](https://explorer-test.qday.info/tx/0x5a0366227c2b2f86e57abbe681d8de638bf43f93de036828f669b9dca9de8688) |
<!-- /gen -->

Checked by the script at the end of the run:

<!-- gen:checks -->
- Months paid on time: 4 (12 transfers to 3 contractors).
- Vault A balance 0.90 to 0.54 tUSD8, down by exactly the 0.36 paid (checked).
- tUSD8 transfers inside migration and stand-in transactions: 0.
- Payee 1 address unchanged: yes. Final mode of the employer: HYBRID.
- Refused or voided as intended: TimelockActive(1796960972), ActionQueued, EarlierCommitPending(0), HybridRequired(), HybridRequired(), QueuedVoided.
<!-- /gen -->

Tests (`forge test`, `node --test test/sdk-vector.test.ts`, CI on every push):

<!-- gen:tests -->
- 46 of 46 Foundry tests pass, 27 of them attacks run against the real verifier bytecode with real ML-DSA-65 signatures.
- 1,000 fuzzed orderings of the commit race: the owner's key always wins, the payee never changes, every month is paid once.
- 48 monthly payments at production values (30-day month and time lock) pass in CI with a mock token; the same test has passed against the real tUSD8 on a copy of Aevum (`FORK=1`, see Run it).
- 2 checks that our key derivation matches QDay's Go SDK test vector byte for byte.
<!-- /gen -->

## The problem

Payroll and vesting run for years under one admin key. That key can add a payee, change where a contractor is paid, or claw funds back. On an EVM chain the admin's public key is visible from its first signed transaction. QDay's own framing ([Q-Day threat](https://qday.io/news/q-day-threat)): "shelf life is better read as how long a key must stay unforgeable. For an address whose public key is already visible, that is as long as funds sit there". [NIST IR 8547](https://nvlpubs.nist.gov/nistpubs/ir/2024/NIST.IR.8547.ipd.pdf) (initial public draft, November 2024, Table 2) disallows ECDSA at 128-bit security after 2035. Nobody knows the date a key breaks, so a key that controls years of pay has to hold for all of those years, and the move has to start while the key is still safe.

QDay's [PQC roadmap](https://wiki.qday.info/guide/handbook/roadmap/pqc-roadmap/) already describes the way out: "existing accounts register an ML-DSA credential, optionally enable a hybrid policy, and can later upgrade to a PQC-native account", with the goal "Existing users can progressively adopt PQC without requiring disruptive asset migration." Two things are left open for a payroll that is running:

- Pay must not stop while the admin key changes.
- Registration is a race. If someone derives the ECDSA key first, they can register their own ML-DSA credential and own the account. ECDSA cannot tell the owner from the attacker, because both sign with the same key.

## What Unbroken Payroll does

- Migration list (`scripts/exposure.ts`): for each payroll vault, whether the admin key has signed before, what it still controls (tUSD8 held, still owed, months left), whether a commit exists, and what signature a payee change needs right now. Vaults with an exposed key and no commit are flagged. A read-only scan of the testnet (`scripts/aevum-scan.ts`, 2026-12-07, block 5089572) found 461 contracts holding tUSD8, 182 of them answering to one ECDSA owner whose public key is already visible, together holding 309,317 of the 333,515 tUSD8 in contracts.
- Commit first, then register: the employer commits to the hash of its new ML-DSA-65 key. A commit can be registered only after a time lock and within a reveal window, only with an ML-DSA-65 signature by the committed key over a digest bound to that commit, and only if no older commit of the same account is still live. The earliest commit wins. Anyone may submit the registration, so the owner does not depend on landing a transaction from its exposed account, and the hybrid policy is on from that transaction: there is no moment where a credential exists while ECDSA alone still rules.
- Graded admin actions (`PayrollVault.act`): what signature an action needs depends on the migration state. While a commit waits, ECDSA-only changes to where money goes are queued for longer than a commit can live and die at registration. After registration every admin action, pause included, needs ECDSA and ML-DSA-65 together (`actHybrid`). Both halves are signatures over one digest with a deadline, so anyone may submit them: the holder of the old key can neither censor the owner nor keep a signed action and land it much later.
- Payroll that keeps running: the agent pays with a session key that is capped per month and expires. Migration does not touch sessions, schedules or the vault balance. Until registration, whoever holds the ECDSA key can still pause or revoke the session (see Limits).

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

- `src/MigrationAuthority.sol`: commits, time lock, earliest-commit rule, registration with proof of possession that also turns the hybrid policy on, rotation (old and new key both sign), revocation (hybrid-signed; it places the owner's next commit in the same transaction, so a revoke never reopens the race, and the account stays frozen until that commit registers), and `verifyHybrid` for vaults. Each hybrid signature covers chain id, the authority, the calling vault, the account, the action hash, a nonce and a deadline, so it works once, on the vault it was made for, and only until the deadline.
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
FORK=1 forge test --match-contract Timeline48 --fork-url https://rpc-test.qday.info   # the 48-month test against the real tUSD8
node scripts/export-abi.ts                       # ABI reference: abi/*.json

# rehearsal on a local copy of Aevum
anvil --fork-url https://rpc-test.qday.info --port 8661 --chain-id 440050 --hardfork shanghai --block-time 1
node scripts/deploy.ts fork && node scripts/demo.ts fork && node scripts/exposure.ts fork

# Aevum testnet: keys are created outside the repository (TENURE_KEYS, a directory outside the repository)
node scripts/keys.ts init testnet        # prints addresses only; fund the funder from faucet.qday.info
node scripts/deploy.ts testnet && node scripts/demo.ts testnet && node scripts/exposure.ts testnet
node scripts/aevum-scan.ts                # read-only scan behind the migration list (dashboard/data/scan.json)
node scripts/site-data.ts && node scripts/readme-evidence.ts
```

The screens in `dashboard/` read `dashboard/data/` and need no build: serve the repository root and open `/dashboard/`.

## Judging criteria and where to look

| Criterion | What we did | Where to look |
|---|---|---|
| Innovation and originality | Migrating an admin key that already runs money, a commit race rule where the older commit wins, pay that never stops. | What Unbroken Payroll does; the run table |
| User experience and presentation | Three product screens at phone width (payroll keys, vault migration, payroll) and three evidence screens (commit race, pay on one time axis, how it works). Every refusal shows its reason. | Live screens |
| Technical quality and platform integration | ML-DSA-65 checked on chain by the unmodified eth-act verifier, scoped session key with a cap and an expiry, key derivation matched to QDay's SDK test vector, Shanghai opcode check in CI. | How it works; tests |
| Real-world utility and market potential | Payroll and vesting run for years under one key; the migration list shows which vaults are exposed, and the scan found 182 testnet contracts with an exposed single owner. | What Unbroken Payroll does |
| Safety, trust and controls | The agent cannot redirect money; after migration ECDSA alone cannot either; refused attempts are on chain; attack tests run against the real verifier. | Limits; `test/Attacks.t.sol` |
| Demo | One command ran every step on the Aevum testnet, and every hash above links to the explorer. | For judges |
| Documentation | Structure, roadmap mapping, demo clock, reproduce steps, limits, AI tool use. | This file |

## Roadmap

- Payee-side withdrawal and per-second accrual on top of the scheduled vault, with a wallet-connected screen for the employer's admin actions (today they are signed from scripts).
- Swap the external verifier for QDay's ML-DSA-65 precompile when it is live, which takes a hybrid action well under the 3.9M gas it costs now.
- `upgradeToPQCAccount` once native PQ accounts ship, so the policy can retire the ECDSA half.
- Mainnet only after an audit. The first users we have in mind are DAOs and studios that already pay contractors from a multisig or a single admin key.

## Limits

- A commit protects only if it exists before the ECDSA key is broken. Vaults without a commit are flagged in the migration list.
- If the employer misses its own reveal window, a later commit can register (`test_limit_ownerMissesRevealWindow`).
- While a commit waits, whoever holds the ECDSA key can pause pay, issue or revoke a session, or cancel a queued change; the owner can undo the pause and the session changes at once, and none of them sends money anywhere new. A session issued then survives registration until the owner revokes it with both signatures.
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
