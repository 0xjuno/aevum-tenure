// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";

/// The verifier bytecode has two MCOPY instructions (offsets 14563 and 14594), a Cancun opcode that Aevum
/// (Shanghai) does not run. This checks that random valid and tampered vectors with 32-byte messages (the only
/// message length Unbroken Payroll uses) give the right answer under evm_version = shanghai, i.e. that branch is not taken.
/// If it ever were, the call would fail and the signature would count as invalid (fail closed, never a false yes).
/// Vectors: scripts/gen-vectors.ts.
contract VerifierShanghaiTest is Test {
    address constant V = address(0x7AcE8B8Da69235e1ae6Ddba20E88A2E5e852B2c1);

    function setUp() public {
        string memory h = vm.readFile("verifier/mldsa65_v3_runtime.hex");
        bytes memory b = bytes(h);
        uint256 n = b.length;
        while (n > 0 && (b[n - 1] == 0x0a || b[n - 1] == 0x0d || b[n - 1] == 0x20)) n--;
        assembly { mstore(b, n) }
        vm.etch(V, vm.parseBytes(string.concat("0x", string(b))));
    }

    function test_mcopyIsReallyRefusedHere() public {
        address m = address(0xC0FFEE);
        vm.etch(m, hex"6001600060005e00"); // PUSH1 1, PUSH1 0, PUSH1 0, MCOPY, STOP
        (bool ok,) = m.call{gas: 100_000}("");
        assertFalse(ok, "this profile must run Shanghai rules");
    }

    function test_randomVectorsUnderShanghai() public {
        uint256 seen;
        while (true) {
            string memory line = vm.readLine("test/vectors/mldsa65_random.txt");
            if (bytes(line).length == 0) break;
            string[] memory parts = vm.split(line, " ");
            bytes memory data = vm.parseBytes(parts[0]);
            bool want = keccak256(bytes(parts[1])) == keccak256("1");
            (bool ok, bytes memory ret) = V.staticcall{gas: 16_000_000}(data);
            bool got = ok && ret.length == 32 && abi.decode(ret, (uint256)) == 1;
            assertEq(got, want, "verifier answer differs from noble under Shanghai");
            seen++;
        }
        assertGe(seen, 64);
    }
}
