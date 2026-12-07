// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./utils/Base.sol";
import {MigrationAuthority} from "../src/MigrationAuthority.sol";
import {PayrollVault} from "../src/PayrollVault.sol";

/// Race orderings (fast mock verifier). The owner commits first; the stand-in gets the ECDSA key at a random
/// later time and tries, in random order and at random times, to commit its own credential, queue a payee
/// change, register right away and register after its own time lock, and to execute the queued change when
/// it matures, and to pause pay once the owner has registered. The owner registers (through a relayer) at a random
/// time inside its reveal window, which turns the hybrid policy on.
/// The agent pays every month. Whatever the order, the owner's key must win, the payee must not change and
/// every due month must be paid exactly once.
contract RaceTest is Base {
    enum Step {
        OWNER_REGISTER,
        S_PAUSE,
        S_COMMIT,
        S_QUEUE,
        S_REGISTER_NOW,
        S_REGISTER_LATER,
        S_EXECUTE,
        PAY
    }

    struct Ev {
        uint64 t;
        Step step;
    }

    bytes32 constant SALT_E = keccak256("employer salt");
    bytes32 constant SALT_S = keccak256("stand-in salt");
    uint256 sIndex = type(uint256).max;
    uint256 sQueue = type(uint256).max;
    uint256 standInWins;

    function setUp() public {
        _setUp(false);
        _addSchedules(6);
        _issueSession(6_500e6, uint64(block.timestamp + 7 * MONTH));
    }

    function testFuzz_ownerWinsAnyOrder(uint64 keyLeak, uint64 lag, uint64 g1, uint64 g2, uint64 g3, uint64 policyLag) public {
        uint64 t0 = uint64(block.timestamp);
        uint256 startBal = token.balanceOf(address(vault));
        _commit("employer", SALT_E);

        uint64 leak = t0 + uint64(bound(keyLeak, 1, TIMELOCK + REVEAL));
        uint64 tR = t0 + TIMELOCK + uint64(bound(lag, 0, REVEAL));
        Ev[] memory evs = new Ev[](16);
        uint256 n;
        evs[n++] = Ev(tR, Step.OWNER_REGISTER);
        evs[n++] = Ev(tR + uint64(bound(policyLag, 0, 3 days)), Step.S_PAUSE);
        uint64 tc = leak + uint64(bound(g1, 0, 20 days));
        evs[n++] = Ev(tc, Step.S_COMMIT);
        uint64 tq = leak + uint64(bound(g2, 0, 20 days));
        evs[n++] = Ev(tq, Step.S_QUEUE);
        evs[n++] = Ev(leak + uint64(bound(g3, 0, 20 days)), Step.S_REGISTER_NOW);
        evs[n++] = Ev(tc + TIMELOCK, Step.S_REGISTER_LATER);
        evs[n++] = Ev(tq + auth.guardDelay(), Step.S_EXECUTE);
        for (uint64 m = 0; m < 6; m++) evs[n++] = Ev(t0 + m * MONTH + 1 hours, Step.PAY);
        _sort(evs, n);

        uint256 paidCalls;
        for (uint256 i = 0; i < n; i++) {
            if (evs[i].t > block.timestamp) vm.warp(evs[i].t);
            Step s = evs[i].step;
            if (s == Step.PAY) {
                _payDue();
                paidCalls++;
            } else {
                _run(s);
            }
        }

        assertEq(standInWins, 0, "stand-in action took effect");
        assertEq(auth.accountOf(employer).credential, keccak256(_pk("employer")), "owner key not registered");
        assertEq(vault.scheduleAt(0).payee, payees[0], "payee changed");
        uint256 paid;
        for (uint256 i = 0; i < 3; i++) {
            assertEq(vault.scheduleAt(i).paid, 6, "month missed or doubled");
            paid += uint256(vault.scheduleAt(i).paid) * vault.scheduleAt(i).amountPerPeriod;
        }
        assertEq(token.balanceOf(address(vault)), startBal - paid, "balance moved by something other than pay");
        assertEq(token.balanceOf(standInPayee), 0);
    }

    function _run(Step s) internal {
        if (s == Step.OWNER_REGISTER) {
            _register(0, "employer", SALT_E);
        } else if (s == Step.S_PAUSE) {
            // After registration the stand-in can no longer stop pay with ECDSA alone.
            vm.prank(employer);
            try vault.act(_simple(PayrollVault.Kind.PAUSE), "", "") {
                standInWins++;
            } catch {}
        } else if (s == Step.S_COMMIT) {
            bytes32 c = auth.commitmentFor(employer, keccak256(_pk("standin")), SALT_S);
            vm.prank(employer);
            try auth.commitPQCCredential(c) returns (uint256 idx) {
                sIndex = idx;
            } catch {}
        } else if (s == Step.S_QUEUE) {
            vm.prank(employer);
            try vault.act(_payeeChange(0, standInPayee), "", "") returns (uint256 q) {
                sQueue = q;
                if (vault.queuedAt(q).state == 2) standInWins++;
            } catch {}
        } else if (s == Step.S_REGISTER_NOW || s == Step.S_REGISTER_LATER) {
            if (sIndex == type(uint256).max) return;
            bytes memory pk = _pk("standin");
            bytes32 c = auth.commitmentFor(employer, keccak256(pk), SALT_S);
            (, bytes memory pop) = _sign("standin", auth.registrationDigest(employer, keccak256(pk), c, auth.epochOf(employer)));
            vm.prank(employer);
            try auth.registerPQCCredential(employer, sIndex, pk, SALT_S, pop) {
                standInWins++;
            } catch {}
        } else if (s == Step.S_EXECUTE) {
            if (sQueue == type(uint256).max) return;
            try vault.executeQueued(sQueue, _payeeChange(0, standInPayee)) {
                if (vault.queuedAt(sQueue).state == 2) standInWins++;
            } catch {}
        }
    }

    function _payDue() internal {
        _payAll();
    }

    function _sort(Ev[] memory a, uint256 n) internal pure {
        for (uint256 i = 1; i < n; i++) {
            Ev memory k = a[i];
            uint256 j = i;
            while (j > 0 && a[j - 1].t > k.t) {
                a[j] = a[j - 1];
                j--;
            }
            a[j] = k;
        }
    }
}
