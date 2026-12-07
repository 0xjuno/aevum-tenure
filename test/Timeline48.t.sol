// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./utils/Base.sol";
import {MigrationAuthority} from "../src/MigrationAuthority.sol";
import {PayrollVault, IERC20} from "../src/PayrollVault.sol";

interface IERC20Full is IERC20 {
    function decimals() external view returns (uint8);
}

/// 48 monthly payments at production values (30-day month, 30-day time lock), with the migration in month 6
/// and a hybrid-signed payee change in month 20. Real verifier and real signatures.
/// Local: forge test --match-contract Timeline48
/// On a copy of Aevum (real tUSD8): FORK=1 forge test --match-contract Timeline48 --fork-url https://rpc-test.qday.info
contract Timeline48Test is Base {
    bytes32 constant SALT_E = keccak256("employer salt");
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    IERC20Full t;

    function setUp() public {
        _setUp(true);
        if (block.chainid == 44005) {
            // Re-point the vault at the real tUSD8 on the fork and fund it with a test balance.
            t = IERC20Full(TUSD8);
            assertEq(t.decimals(), 6);
            vault = new PayrollVault(IERC20(TUSD8), auth, employer, treasury, MONTH, uint64(block.timestamp));
            deal(TUSD8, address(vault), 400_000e6);
        } else {
            t = IERC20Full(address(token));
        }
        _addSchedules(48);
        _issueSession(6_500e6, uint64(block.timestamp + 48 * MONTH + 1));
    }

    function test_48months_migrationMidway_noGap_noFundsMoved() public {
        uint256 start = t.balanceOf(address(vault));
        uint256 e;
        address newPayee2 = makeAddr("payee2-new-address");
        for (uint256 m = 0; m < 48; m++) {
            if (m == 6) e = _commit("employer", SALT_E);
            if (m == 7) {
                uint256 before = t.balanceOf(address(vault));
                _register(e, "employer", SALT_E);
                _policyOn("employer");
                assertEq(t.balanceOf(address(vault)), before, "migration moved funds");
                assertEq(uint256(auth.modeOf(employer)), uint256(MigrationAuthority.Mode.HYBRID));
            }
            if (m == 20) _hybridAct("employer", _payeeChange(2, newPayee2));
            _payAll();
            vm.warp(block.timestamp + MONTH);
        }
        for (uint256 i = 0; i < 3; i++) assertEq(vault.scheduleAt(i).paid, 48);
        assertEq(t.balanceOf(address(vault)), start - 48 * 6_500e6);
        assertEq(t.balanceOf(payees[0]), 48 * 3_000e6);
        assertEq(t.balanceOf(payees[2]), 20 * 1_500e6);
        assertEq(t.balanceOf(newPayee2), 28 * 1_500e6);
        assertEq(vault.obligations(), 0);
        // Nothing more is due after month 48.
        vm.expectRevert(abi.encodeWithSelector(PayrollVault.NothingDue.selector, 0));
        _payAll();
    }
}
