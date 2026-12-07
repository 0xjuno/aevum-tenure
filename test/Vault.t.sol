// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./utils/Base.sol";
import {MigrationAuthority} from "../src/MigrationAuthority.sol";
import {PayrollVault} from "../src/PayrollVault.sol";

/// Grade rules per mode, queue life, rotation, revocation (fast mock verifier).
contract VaultTest is Base {
    bytes32 constant SALT_E = keccak256("employer salt");

    function setUp() public {
        _setUp(false);
        _addSchedules(12);
        _issueSession(6_500e6, uint64(block.timestamp + 12 * MONTH));
    }

    function test_modes() public {
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.LEGACY_OPEN));
        uint256 e = _commit("employer", SALT_E);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.LEGACY_GUARDED));
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.LEGACY_GUARDED));
        _policyOn("employer");
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
    }

    function test_openModeActsAtOnce() public {
        uint256 q = _ecdsaAct(_payeeChange(1, makeAddr("p1b")));
        assertEq(vault.queuedAt(q).state, 2);
        assertEq(vault.scheduleAt(1).payee, makeAddr("p1b"));
    }

    function test_guardedRouteWaitsAndRunsIfNothingChanges() public {
        _commit("employer", SALT_E);
        uint256 q = _ecdsaAct(_payeeChange(1, makeAddr("p1b")));
        uint64 eta = uint64(block.timestamp) + auth.guardDelay();
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(PayrollVault.TooEarly.selector, eta));
        vault.executeQueued(q, _payeeChange(1, makeAddr("p1b")));
        // The owner never registers: the commit expires, nothing moved the epoch, so the change runs.
        vm.warp(block.timestamp + auth.guardDelay());
        vm.prank(employer);
        vault.executeQueued(q, _payeeChange(1, makeAddr("p1b")));
        assertEq(vault.scheduleAt(1).payee, makeAddr("p1b"));
    }

    function test_guardedOperateActsAtOnce() public {
        _commit("employer", SALT_E);
        address agent2 = makeAddr("agent2");
        _ecdsaAct(PayrollVault.Action(PayrollVault.Kind.ISSUE_SESSION, 0, agent2, 1e6, uint64(block.timestamp + MONTH), 0));
        (uint128 cap,) = vault.sessions(agent2);
        assertEq(cap, 1e6);
    }

    function test_hybridActsAtOnceWhenCredentialRegistered() public {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
        _hybridAct("employer", _payeeChange(2, makeAddr("p2b")));
        assertEq(vault.scheduleAt(2).payee, makeAddr("p2b"));
    }

    function test_pauseAlwaysEcdsa_unpauseNeedsHybridAfterMigration() public {
        _migrate();
        vm.prank(employer);
        vault.pause();
        vm.expectRevert(PayrollVault.IsPaused.selector);
        _payAll();
        vm.prank(employer);
        vm.expectRevert(PayrollVault.HybridRequired.selector);
        vault.act(PayrollVault.Action(PayrollVault.Kind.UNPAUSE, 0, address(0), 0, 0, 0), "", "");
        _hybridAct("employer", PayrollVault.Action(PayrollVault.Kind.UNPAUSE, 0, address(0), 0, 0, 0));
        _payAll();
    }

    function test_rotateThenOldKeyRefused() public {
        _migrate();
        bytes memory newPk = _pk("rotate");
        bytes32 h = keccak256(abi.encode("rotatePQCCredential", keccak256(newPk)));
        bytes32 d = auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer));
        (bytes memory oldPk, bytes memory oldSig) = _sign("employer", d);
        (, bytes memory newSig) = _sign("rotate", d);
        vm.prank(employer);
        auth.rotatePQCCredential(oldPk, oldSig, newPk, newSig);
        assertEq(auth.accountOf(employer).credential, keccak256(newPk));
        PayrollVault.Action memory a = _payeeChange(0, makeAddr("p0b"));
        bytes32 ah = vault.actionHash(a);
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(vault), ah, auth.nonceOf(employer)));
        vm.prank(employer);
        vm.expectRevert(MigrationAuthority.KeyMismatch.selector);
        vault.act(a, pk, sig);
        _hybridAct("rotate", a);
        assertEq(vault.scheduleAt(0).payee, makeAddr("p0b"));
    }

    function test_revokeFreezesUntilNewCredential() public {
        _migrate();
        (bytes memory pk, bytes memory sig) = _sign("employer", auth.hybridDigest(employer, address(auth), keccak256("revokePQCCredential"), auth.nonceOf(employer)));
        vm.prank(employer);
        auth.revokePQCCredential(pk, sig);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.FROZEN));
        vm.prank(employer);
        vm.expectRevert(PayrollVault.Frozen.selector);
        vault.act(_payeeChange(0, standInPayee), "", "");
        _payAll(); // payments still run on the existing session
        uint256 e2 = _commit("rotate", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e2, "rotate", SALT_E);
        assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
    }

    function test_notAdmin() public {
        vm.prank(makeAddr("x"));
        vm.expectRevert(PayrollVault.NotAdmin.selector);
        vault.act(_payeeChange(0, standInPayee), "", "");
        vm.prank(makeAddr("x"));
        vm.expectRevert(PayrollVault.NotAdmin.selector);
        vault.pause();
    }

    function test_clawbackGoesToTreasury() public {
        _migrate();
        _hybridAct("employer", PayrollVault.Action(PayrollVault.Kind.CLAWBACK, 0, address(0), 10_000e6, 0, 0));
        assertEq(token.balanceOf(treasury), 10_000e6);
    }

    function testFuzz_payOncePerDuePeriod(uint8 months, uint16 extraCalls) public {
        uint256 m = bound(months, 1, 12);
        uint256 calls = bound(extraCalls, 0, 5);
        for (uint256 i = 0; i < m; i++) {
            _payAll();
            for (uint256 k = 0; k < calls; k++) {
                vm.prank(agent);
                uint256[] memory ids = new uint256[](1);
                ids[0] = k % 3;
                try vault.pay(ids) {
                    revert("paid twice");
                } catch {}
            }
            vm.warp(block.timestamp + MONTH);
        }
        for (uint256 i = 0; i < 3; i++) assertEq(vault.scheduleAt(i).paid, m);
    }

    // Known limit: if the owner misses its own reveal window, a later commit (the stand-in's) can register.
    function test_limit_ownerMissesRevealWindow() public {
        _commit("employer", SALT_E);
        vm.warp(block.timestamp + 1 days);
        bytes32 c = auth.commitmentFor(employer, keccak256(_pk("standin")), keccak256("s"));
        vm.prank(employer);
        uint256 s = auth.commitPQCCredential(c);
        vm.warp(block.timestamp + TIMELOCK + REVEAL);
        bytes memory pk = _pk("standin");
        (, bytes memory pop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk)));
        vm.prank(employer);
        auth.registerPQCCredential(s, pk, keccak256("s"), pop);
        assertEq(auth.accountOf(employer).credential, keccak256(pk));
    }

    function _migrate() internal {
        uint256 e = _commit("employer", SALT_E);
        vm.warp(block.timestamp + TIMELOCK);
        _register(e, "employer", SALT_E);
        _policyOn("employer");
    }
}
