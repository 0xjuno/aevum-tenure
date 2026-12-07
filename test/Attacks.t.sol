// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./utils/Base.sol";
import {MigrationAuthority} from "../src/MigrationAuthority.sol";
import {PayrollVault, IERC20} from "../src/PayrollVault.sol";

/// Attacks with the real ML-DSA-65 verifier bytecode and real noble post-quantum signatures (FFI).
/// The stand-in holds a copy of the employer's ECDSA key (as after Q-Day) and its own ML-DSA key.
/// Every attack must be stopped; the honest path next to it must still work.
contract AttacksTest is Base {
    bytes32 constant SALT_E = keccak256("employer salt");
    bytes32 constant SALT_S = keccak256("stand-in salt");

    function setUp() public {
        _setUp(true);
        _addSchedules(48);
        _issueSession(6_500e6, uint64(block.timestamp + 48 * MONTH));
    }

    // A1: the stand-in registers its own credential at once, with no waiting commit.
    function test_A1_standInCannotRegisterWithoutTimelock() public {
        _commit("employer", SALT_E);
        vm.warp(block.timestamp + 1 days);
        uint256 s = _commit("standin", SALT_S);
        bytes memory pk = _pk("standin");
        (, bytes memory pop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk)));
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(MigrationAuthority.TimelockActive.selector, uint64(block.timestamp) + TIMELOCK));
        auth.registerPQCCredential(s, pk, SALT_S, pop);
    }

    // A2: after its own time lock, the stand-in still loses to the owner's older commit.
    function test_A2_earlierCommitWins() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + 2 days);
        uint256 s = _commit("standin", SALT_S);
        vm.warp(block.timestamp + TIMELOCK);
        bytes memory pk = _pk("standin");
        (, bytes memory pop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk)));
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(MigrationAuthority.EarlierCommitPending.selector, e));
        auth.registerPQCCredential(s, pk, SALT_S, pop);

        _register(e, "employer", SALT_E);
        assertEq(auth.accountOf(employer).credential, keccak256(_pk("employer")));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.CredentialExists.selector);
        auth.registerPQCCredential(s, pk, SALT_S, pop);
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
        vm.prank(employer);
        vault.executeQueued(q, _payeeChange(0, standInPayee));
        assertEq(vault.queuedAt(q).state, 3);
        assertEq(vault.scheduleAt(0).payee, payees[0]);
    }

    // A4: after the hybrid policy, ECDSA alone cannot change a payee.
    function test_A4_ecdsaAloneRefusedAfterHybrid() public {
        _migrate();
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(_payeeChange(0, standInPayee), "", "");
        // The stand-in signs with its own ML-DSA key: wrong key.
        bytes32 h = vault.actionHash(_payeeChange(0, standInPayee));
        (bytes memory pk, bytes memory sig) = _sign("standin", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        vault.act(_payeeChange(0, standInPayee), pk, sig);
    }

    // A5: replaying the owner's hybrid signature fails (nonce moved).
    function test_A5_replayRefused() public {
        _migrate();
        PayrollVault.Action memory a = _payeeChange(1, makeAddr("newPayee1"));
        bytes32 h = vault.actionHash(a);
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer)));
        vm.prank(employer);
        vault.act(a, pk, sig);
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        vault.act(a, pk, sig);
    }

    // A6: a signature made for this vault does not work on another vault of the same employer.
    function test_A6_crossVaultRefused() public {
        _migrate();
        PayrollVault other = new PayrollVault(IERC20(address(token)), auth, employer, treasury, MONTH, uint64(block.timestamp));
        PayrollVault.Action memory a = _payeeChange(0, standInPayee);
        bytes32 h = vault.actionHash(a);
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        other.act(a, pk, sig);
    }

    // A7: copying the owner's revealed key and salt does not help without the owner's ML-DSA signature.
    function test_A7_frontRunRevealNeedsProofOfPossession() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        bytes memory pk = _pk("employer");
        (, bytes memory wrongPop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        auth.registerPQCCredential(e, pk, SALT_E, wrongPop);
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
        (bytes memory pk, bytes memory sig) = _sign("standin", auth.hybridDigest(employer, address(auth), keccak256("revokePQCCredential"), auth.nonceOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        auth.revokePQCCredential(pk, sig);
    }

    function test_A13_standInCannotRotateToOwnKey() public {
        _migrate();
        bytes memory newPk = _pk("standin");
        bytes32 h = keccak256(abi.encode("rotatePQCCredential", keccak256(newPk)));
        bytes32 d = auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer));
        (, bytes memory newSig) = _sign("standin", d);
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        auth.rotatePQCCredential(newPk, newSig, newPk, newSig);
    }

    // A14: no switch back to ECDSA-only.
    function test_A14_noDowngrade() public {
        _migrate();
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.PolicyUnchanged.selector);
        auth.setAccountPolicy(MigrationAuthority.Policy.HYBRID, "", "");
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.PolicyDowngrade.selector);
        auth.setAccountPolicy(MigrationAuthority.Policy.ECDSA_ONLY, "", "");
    }

    // A15: a signature over the wrong digest (another action) does not pass.
    function test_A15_signatureForOtherActionRefused() public {
        _migrate();
        bytes32 h = vault.actionHash(_payeeChange(2, makeAddr("innocent")));
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.BadSignature.selector);
        vault.act(_payeeChange(2, standInPayee), pk, sig);
    }

    // A16: commit spam is bounded.
    function test_A16_commitSpamBounded() public {
        _commit("employer", SALT_E);
        for (uint256 i = 1; i < 16; i++) {
            vm.prank(employer);
            auth.commitPQCCredential(keccak256(abi.encode(i)));
        }
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.TooManyCommits.selector);
        auth.commitPQCCredential(keccak256("one more"));
    }

    // Honest path: payroll keeps paying through the whole migration and the balance only drops by pay.
    function test_honest_paymentsContinueThroughMigration() public {
        uint256 start = token.balanceOf(address(vault));
        _payAll(); // month 0
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + MONTH);
        _payAll(); // month 1, commit waiting
        _register(e, "employer", SALT_E);
        _policyOn("employer");
        vm.warp(block.timestamp + MONTH);
        _payAll(); // month 2, hybrid on
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
        assertEq(token.balanceOf(address(vault)), start - 3 * 6_500e6);
        for (uint256 i = 0; i < 3; i++) assertEq(vault.scheduleAt(i).paid, 3);
        assertEq(token.balanceOf(payees[0]), 9_000e6);
    }

    function _migrate() internal {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
        _policyOn("employer");
    }
}
