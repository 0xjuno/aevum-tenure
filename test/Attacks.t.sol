// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./utils/Base.sol";
import {MigrationAuthority} from "../src/MigrationAuthority.sol";
import {PayrollVault, IERC20} from "../src/PayrollVault.sol";

/// Attacks with the real ML-DSA-65 verifier bytecode and real noble post-quantum signatures (FFI).
/// The stand-in holds a copy of the employer's ECDSA key (as after Q-Day) and its own ML-DSA key.
/// Every attack must be stopped; the honest path at the end must still work.
/// A17 to A23 are the findings of the independent review of 12-07, kept as regression tests.
contract AttacksTest is Base {
    bytes32 constant SALT_E = keccak256("employer salt");
    bytes32 constant SALT_S = keccak256("stand-in salt");
    bytes32 constant SALT_N = keccak256("next salt");

    function setUp() public {
        _setUp(true);
        _addSchedules(48);
        _issueSession(6_500e6, uint64(block.timestamp + 48 * MONTH));
    }

    /// Builds the stand-in's registration, then expects `err` (empty = success) on the register call itself.
    function _standInRegister(uint256 index, bytes32 salt, bytes memory err) internal {
        bytes memory pk = _pk("standin");
        bytes32 c = auth.commitmentFor(employer, keccak256(pk), salt);
        (, bytes memory pop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk), c, auth.epochOf(employer)));
        vm.prank(employer);
        if (err.length > 0) vm.expectRevert(err);
        auth.registerPQCCredential(employer, index, pk, salt, pop);
    }

    function _standInCommit(bytes32 salt) internal returns (uint256) {
        bytes32 c = auth.commitmentFor(employer, keccak256(_pk("standin")), salt);
        vm.prank(employer);
        return auth.commitPQCCredential(c);
    }

    function _migrate() internal {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
    }

    // A1: the stand-in registers its own credential at once, with no waiting commit.
    function test_A1_standInCannotRegisterWithoutTimelock() public {
        _commit("employer", SALT_E);
        vm.warp(block.timestamp + 1 days);
        uint256 s = _standInCommit(SALT_S);
        _standInRegister(s, SALT_S, abi.encodeWithSelector(MigrationAuthority.TimelockActive.selector, uint64(block.timestamp) + TIMELOCK));
    }

    // A2: after its own time lock, the stand-in still loses to the owner's older commit.
    function test_A2_earlierCommitWins() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + 2 days);
        uint256 s = _standInCommit(SALT_S);
        vm.warp(block.timestamp + TIMELOCK);
        _standInRegister(s, SALT_S, abi.encodeWithSelector(MigrationAuthority.EarlierCommitPending.selector, e));
        _register(e, "employer", SALT_E);
        assertEq(auth.accountOf(employer).credential, keccak256(_pk("employer")));
        _standInRegister(s, SALT_S, abi.encodeWithSelector(MigrationAuthority.CredentialExists.selector));
    }

    // A3: an ECDSA-only payee change during the wait is queued, then dies when the owner registers.
    function test_A3_queuedPayeeChangeDiesOnRegistration() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + 3 days);
        uint256 q = _ecdsaAct(_payeeChange(0, standInPayee));
        assertEq(vault.queuedAt(q).state, 1);
        assertEq(vault.scheduleAt(0).payee, payees[0]);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
        vm.warp(block.timestamp + auth.guardDelay());
        vault.executeQueued(q, _payeeChange(0, standInPayee));
        assertEq(vault.queuedAt(q).state, 3);
        assertEq(vault.scheduleAt(0).payee, payees[0]);
    }

    // A4: after registration, ECDSA alone cannot change a payee, and the stand-in's own ML-DSA key is the wrong key.
    function test_A4_ecdsaAloneRefusedAfterRegistration() public {
        _migrate();
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(_payeeChange(0, standInPayee));
        bytes32 h = vault.actionHash(_payeeChange(0, standInPayee));
        (bytes memory pk, bytes memory sig) = _sign("standin", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        vault.actHybrid(_payeeChange(0, standInPayee), MigrationAuthority.Hybrid(pk, sig, dl(), ""));
    }

    // A5: replaying the owner's hybrid signature fails (nonce moved).
    function test_A5_replayRefused() public {
        _migrate();
        PayrollVault.Action memory a = _payeeChange(1, makeAddr("newPayee1"));
        bytes32 h = vault.actionHash(a);
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), ""));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), ""));
    }

    // A6: a signature made for this vault does not work on another vault of the same employer.
    function test_A6_crossVaultRefused() public {
        _migrate();
        PayrollVault other = new PayrollVault(IERC20(address(token)), auth, employer, treasury, MONTH, uint64(block.timestamp));
        PayrollVault.Action memory a = _payeeChange(0, standInPayee);
        bytes32 h = vault.actionHash(a);
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        other.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), ""));
    }

    // A7: copying the owner's revealed key and salt does not help without the owner's ML-DSA signature.
    function test_A7_frontRunRevealNeedsProofOfPossession() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        bytes memory pk = _pk("employer");
        bytes32 c = auth.commitmentFor(employer, keccak256(pk), SALT_E);
        (, bytes memory wrongPop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk), c, auth.epochOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        auth.registerPQCCredential(employer, e, pk, SALT_E, wrongPop);
    }

    // A8 to A11: the agent session cannot pay twice, over its cap, after expiry, or without a session.
    function test_A8_noDoublePayInOnePeriod() public {
        _payAll();
        vm.expectRevert(abi.encodeWithSelector(PayrollVault.NothingDue.selector, 0));
        _payAll();
    }

    function test_A9_capHolds() public {
        _issueSession(5_000e6, uint64(block.timestamp + MONTH));
        vm.expectRevert(abi.encodeWithSelector(PayrollVault.OverCap.selector, 6_500e6, 5_000e6));
        _payAll();
    }

    function test_A10_expiredSession() public {
        _issueSession(6_500e6, uint64(block.timestamp + 1 days));
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(PayrollVault.SessionExpired.selector);
        _payAll();
    }

    function test_A11_strangerCannotPay() public {
        uint256[] memory ids = new uint256[](1);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(PayrollVault.NotAgent.selector);
        vault.pay(ids);
    }

    // A12, A13: the stand-in cannot revoke or rotate the owner's credential.
    function test_A12_standInCannotRevoke() public {
        _migrate();
        bytes32 nc = keccak256("stand-in next");
        bytes32 h = keccak256(abi.encode("revokePQCCredential", nc));
        (bytes memory pk, bytes memory sig) = _sign("standin", auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        auth.revokePQCCredential(employer, MigrationAuthority.Hybrid(pk, sig, dl(), ""), nc);
    }

    function test_A13_standInCannotRotateToOwnKey() public {
        _migrate();
        bytes memory newPk = _pk("standin");
        bytes32 h = keccak256(abi.encode("rotatePQCCredential", keccak256(newPk)));
        bytes32 d = auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer), dl());
        (, bytes memory newSig) = _sign("standin", d);
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        auth.rotatePQCCredential(employer, MigrationAuthority.Hybrid(newPk, newSig, dl(), ""), newPk, newSig);
    }

    // A14: after migration the stand-in cannot stop pay: pause and session revoke need the hybrid signature.
    function test_A14_standInCannotPauseOrRevokeSessionAfterMigration() public {
        _migrate();
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(_simple(PayrollVault.Kind.PAUSE));
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(PayrollVault.Action(PayrollVault.Kind.REVOKE_SESSION, 0, agent, 0, 0, 0));
        _payAll();
    }

    // A15: a signature over another action does not pass.
    function test_A15_signatureForOtherActionRefused() public {
        _migrate();
        bytes32 h = vault.actionHash(_payeeChange(2, makeAddr("innocent")));
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        vault.actHybrid(_payeeChange(2, standInPayee), MigrationAuthority.Hybrid(pk, sig, dl(), ""));
    }

    // A16: commit spam is bounded and does not displace the owner's older commit.
    function test_A16_commitSpamBounded() public {
        uint256 e = _commit("employer", SALT_E);
        for (uint256 i = 1; i < 16; i++) {
            vm.prank(employer);
            auth.commitPQCCredential(keccak256(abi.encode(i)));
        }
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.TooManyCommits.selector);
        auth.commitPQCCredential(keccak256("one more"));
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
    }

    // A17 (review R1): a revoke places the owner's next commit in the same tx, so a stand-in commit in the same
    // block is later and loses.
    function test_A17_revokeDoesNotReopenRace() public {
        _migrate();
        uint256 n = _revoke("employer", "rotate", SALT_N);
        uint256 s = _standInCommit(SALT_S);
        assertGt(s, n);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.FROZEN));
        vm.warp(block.timestamp + TIMELOCK);
        _standInRegister(s, SALT_S, abi.encodeWithSelector(MigrationAuthority.EarlierCommitPending.selector, n));
        _register(n, "rotate", SALT_N);
        assertEq(auth.accountOf(employer).credential, keccak256(_pk("rotate")));
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
    }

    // A18 (review R1d): the owner's old proof of possession cannot be replayed to re-register the revoked key,
    // even after the owner's next commit has expired.
    function test_A18_oldProofCannotReregisterRevokedKey() public {
        bytes memory pkE = _pk("employer");
        bytes32 c0 = auth.commitmentFor(employer, keccak256(pkE), SALT_E);
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        (, bytes memory oldPop) = _sign("employer", auth.registrationDigest(employer, keccak256(pkE), c0, auth.epochOf(employer)));
        vm.prank(relayer);
        auth.registerPQCCredential(employer, e, pkE, SALT_E, oldPop);
        uint64 tRevoke = uint64(block.timestamp);
        _revoke("employer", "rotate", SALT_N);
        vm.warp(block.timestamp + 2 days);
        vm.prank(employer);
        uint256 s = auth.commitPQCCredential(c0); // the stand-in re-commits the owner's old key and salt
        vm.warp(tRevoke + TIMELOCK + REVEAL + 1); // the owner's next commit has expired; this one is open
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        auth.registerPQCCredential(employer, s, pkE, SALT_E, oldPop);
    }

    // A19 (review R2): revoking never drops the account back to ECDSA-only.
    function test_A19_revokeFreezesNotOpens() public {
        _migrate();
        _revoke("employer", "rotate", SALT_N);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.FROZEN));
        vm.prank(employer);
        vm.expectRevert(PayrollVault.Frozen.selector);
        vault.act(PayrollVault.Action(PayrollVault.Kind.SET_TREASURY, 0, standInPayee, 0, 0, 0));
        vm.prank(employer);
        vm.expectRevert(PayrollVault.Frozen.selector);
        vault.act(_simple(PayrollVault.Kind.PAUSE));
        _payAll(); // scheduled pay keeps running on the existing session
    }

    // A20 (review R3): registration turns hybrid on in the same tx; there is no ECDSA-only window to queue into.
    function test_A20_noEcdsaWindowAfterRegistration() public {
        _migrate();
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(_payeeChange(0, standInPayee));
    }

    // A21 (review R4): a change queued in the owner's commit block cannot mature inside the owner's last second.
    function test_A21_queuedCannotMatureInsideRevealWindow() public {
        uint64 t = uint64(block.timestamp);
        uint256 e = _commit("employer", SALT_E);
        uint256 q = _ecdsaAct(_payeeChange(0, standInPayee));
        vm.warp(t + TIMELOCK + REVEAL);
        vm.expectRevert(abi.encodeWithSelector(PayrollVault.TooEarly.selector, t + auth.guardDelay()));
        vault.executeQueued(q, _payeeChange(0, standInPayee));
        _register(e, "employer", SALT_E);
        vm.warp(t + auth.guardDelay());
        vault.executeQueued(q, _payeeChange(0, standInPayee));
        assertEq(vault.scheduleAt(0).payee, payees[0]);
    }

    // A22 (review R5): duplicate ids cannot pay two periods of one schedule in one call.
    function test_A22_duplicateIdsRefused() public {
        vm.warp(block.timestamp + MONTH);
        uint256[] memory ids = new uint256[](2);
        vm.prank(agent);
        vm.expectRevert(PayrollVault.IdsNotIncreasing.selector);
        vault.pay(ids);
    }

    // A23 (review A): the owner does not need its exposed EOA to register; a relayer submits, and the record names it.
    function test_A23_registrationRelayed() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        vm.deal(employer, 0); // the stand-in swept the EOA's gas
        vm.expectEmit(true, true, false, false, address(auth));
        emit MigrationAuthority.CredentialRegistered(employer, e, keccak256(_pk("employer")), 1, relayer);
        _register(e, "employer", SALT_E);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
    }

    // A24 (second review F1): a pause and a session kill slipped in just before registration do not stop pay for
    // good. The owner undoes both after registration through a relayer, without its exposed EOA.
    function test_A24_pauseBeforeRegistrationUndoneByRelayedHybrid() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _ecdsaAct(_simple(PayrollVault.Kind.PAUSE)); // stand-in, still LEGACY_GUARDED
        _ecdsaAct(PayrollVault.Action(PayrollVault.Kind.ISSUE_SESSION, 0, agent, 1, uint64(block.timestamp), 0));
        _register(e, "employer", SALT_E);
        _relayedHybrid("employer", _simple(PayrollVault.Kind.UNPAUSE), relayer);
        _relayedHybrid("employer", PayrollVault.Action(PayrollVault.Kind.ISSUE_SESSION, 0, agent, 6_500e6, uint64(block.timestamp + 48 * MONTH), 0), relayer);
        _payAll();
        assertFalse(vault.paused());
    }

    // A25 (second review F2): a captured, signed revoke cannot be landed after its deadline.
    function test_A25_capturedRevokeExpires() public {
        _migrate();
        bytes32 nc = auth.commitmentFor(employer, keccak256(_pk("rotate")), SALT_N);
        bytes32 h = keccak256(abi.encode("revokePQCCredential", nc));
        uint64 deadline = dl();
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer), deadline));
        vm.warp(deadline + 1);
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(MigrationAuthority.Expired.selector, deadline));
        auth.revokePQCCredential(employer, MigrationAuthority.Hybrid(pk, sig, deadline, ""), nc);
    }

    // A26 (second review F3): a queued change that nobody ran in time cannot be run months later by a third party.
    function test_A26_staleQueuedChangeExpires() public {
        _commit("employer", SALT_E);
        uint256 q = _ecdsaAct(_payeeChange(1, standInPayee));
        vm.warp(block.timestamp + 200 days);
        vm.prank(makeAddr("third party"));
        vault.executeQueued(q, _payeeChange(1, standInPayee));
        assertEq(vault.queuedAt(q).state, 3);
        assertEq(vault.scheduleAt(1).payee, payees[1]);
    }

    // A27: a relayed hybrid action needs the employer's ECDSA signature; a missing or foreign one is refused.
    function test_A27_relayedHybridNeedsEmployerEcdsa() public {
        _migrate();
        PayrollVault.Action memory a = _payeeChange(0, standInPayee);
        bytes32 d = auth.hybridDigest(employer, address(vault), vault.actionHash(a), auth.nonceOf(employer), dl());
        (bytes memory pk, bytes memory sig) = _sign("employer", d);
        vm.prank(relayer);
        vm.expectRevert(MigrationAuthority.BadEcdsaSignature.selector);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), ""));
        (uint8 v, bytes32 r, bytes32 s2) = vm.sign(uint256(keccak256("someone else")), keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", d)));
        vm.prank(relayer);
        vm.expectRevert(MigrationAuthority.BadEcdsaSignature.selector);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), abi.encodePacked(r, s2, v)));
    }

    // Honest path: payroll keeps paying through the whole migration and the balance only drops by pay.
    function test_honest_paymentsContinueThroughMigration() public {
        uint256 start = token.balanceOf(address(vault));
        _payAll(); // month 0
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + MONTH);
        _payAll(); // month 1, commit waiting
        _register(e, "employer", SALT_E);
        _hybridAct("employer", _payeeChange(2, makeAddr("payee2-new")));
        vm.warp(block.timestamp + MONTH);
        _payAll(); // month 2, hybrid
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
        assertEq(token.balanceOf(address(vault)), start - 3 * 6_500e6);
        for (uint256 i = 0; i < 3; i++) assertEq(vault.scheduleAt(i).paid, 3);
        assertEq(token.balanceOf(payees[0]), 9_000e6);
        assertEq(token.balanceOf(makeAddr("payee2-new")), 1_500e6);
    }
}
