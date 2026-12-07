// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MigrationAuthority} from "../../src/MigrationAuthority.sol";
import {PayrollVault, IERC20} from "../../src/PayrollVault.sol";
import {MockMlDsa, MockToken} from "./Mocks.sol";

/// Shared setup. Production values: a pay period and the time lock are 30 days, the reveal window 30 days.
/// `realVerifier` puts the unmodified eth-act ML-DSA-65 v3 bytecode at a fixed address and signs through
/// scripts/ffi-sign.ts (noble post-quantum library, public test phrases). Otherwise a fast mock is used.
abstract contract Base is Test {
    uint64 constant MONTH = 30 days;
    uint64 constant TIMELOCK = 30 days;
    uint64 constant REVEAL = 30 days;
    uint256 constant PK_LEN = 1952;
    uint256 constant SIG_LEN = 3309;

    address employer = makeAddr("employer"); // the employer's ECDSA admin; the stand-in holds the same key
    address agent = makeAddr("agent");
    address treasury = makeAddr("treasury");
    address[3] payees = [makeAddr("payee0"), makeAddr("payee1"), makeAddr("payee2")];
    address standInPayee = makeAddr("standInPayee");

    MigrationAuthority auth;
    PayrollVault vault;
    MockToken token;
    address verifierAddr;
    bool realVerifier;

    function _setUp(bool real) internal {
        realVerifier = real;
        if (real) {
            verifierAddr = address(0x7AcE8B8Da69235e1ae6Ddba20E88A2E5e852B2c1);
            string memory hexCode = vm.readFile("verifier/mldsa65_v3_runtime.hex");
            vm.etch(verifierAddr, vm.parseBytes(string.concat("0x", _trim(hexCode))));
        } else {
            verifierAddr = address(new MockMlDsa());
        }
        vm.warp(1_800_000_000);
        token = new MockToken();
        auth = new MigrationAuthority(verifierAddr, TIMELOCK, REVEAL);
        vault = new PayrollVault(IERC20(address(token)), auth, employer, treasury, MONTH, uint64(block.timestamp));
        token.mint(address(vault), 1_000_000e6);
    }

    function _trim(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 n = b.length;
        while (n > 0 && (b[n - 1] == 0x0a || b[n - 1] == 0x0d || b[n - 1] == 0x20)) n--;
        bytes memory out = new bytes(n);
        for (uint256 i = 0; i < n; i++) out[i] = b[i];
        return string(out);
    }

    // Keys: "employer", "standin", "rotate", "other"

    mapping(string => bytes) internal pkCache;

    function _pk(string memory name) internal returns (bytes memory pk) {
        pk = pkCache[name];
        if (pk.length != 0) return pk;
        if (realVerifier) {
            (pk,) = abi.decode(_ffi(name, bytes32(0)), (bytes, bytes));
            pkCache[name] = pk;
        } else {
            pk = new bytes(PK_LEN);
            bytes32 seed = keccak256(bytes(name));
            for (uint256 i = 0; i < PK_LEN; i += 32) {
                bytes32 w = keccak256(abi.encode(seed, i));
                for (uint256 j = 0; j < 32 && i + j < PK_LEN; j++) pk[i + j] = w[j];
            }
        }
    }

    function _sign(string memory name, bytes32 digest) internal returns (bytes memory pk, bytes memory sig) {
        if (realVerifier) return abi.decode(_ffi(name, digest), (bytes, bytes));
        pk = _pk(name);
        sig = new bytes(SIG_LEN);
        bytes32 tag = keccak256(abi.encodePacked(pk, digest));
        for (uint256 j = 0; j < 32; j++) sig[j] = tag[j];
    }

    function _ffi(string memory name, bytes32 digest) internal returns (bytes memory) {
        string[] memory cmd = new string[](4);
        cmd[0] = "node";
        cmd[1] = "scripts/ffi-sign.ts";
        cmd[2] = name;
        cmd[3] = vm.toString(digest);
        return vm.ffi(cmd);
    }

    // Migration steps, all sent from the employer's ECDSA account.

    function _commit(string memory name, bytes32 salt) internal returns (uint256 index) {
        bytes32 c = auth.commitmentFor(employer, keccak256(_pk(name)), salt);
        vm.prank(employer);
        index = auth.commitPQCCredential(c);
    }

    address relayer = makeAddr("relayer");

    /// Registration may be submitted by anyone; the tests use a relayer, not the employer's EOA.
    function _register(uint256 index, string memory name, bytes32 salt) internal {
        bytes memory pk = _pk(name);
        bytes32 c = auth.commitmentFor(employer, keccak256(pk), salt);
        (, bytes memory pop) = _sign(name, auth.registrationDigest(employer, keccak256(pk), c, auth.epochOf(employer)));
        vm.prank(relayer);
        auth.registerPQCCredential(employer, index, pk, salt, pop);
    }

    function _revoke(string memory current, string memory next, bytes32 nextSalt) internal returns (uint256 nextIndex) {
        bytes32 nc = auth.commitmentFor(employer, keccak256(_pk(next)), nextSalt);
        bytes32 h = keccak256(abi.encode("revokePQCCredential", nc));
        (bytes memory pk, bytes memory sig) = _sign(current, auth.hybridDigest(employer, address(auth), h, auth.nonceOf(employer), dl()));
        nextIndex = auth.commitCount(employer);
        vm.prank(employer);
        auth.revokePQCCredential(employer, MigrationAuthority.Hybrid(pk, sig, dl(), ""), nc);
    }

    function dl() internal view returns (uint64) {
        return uint64(block.timestamp + 1 days);
    }

    function _hybridAct(string memory name, PayrollVault.Action memory a) internal {
        bytes32 h = keccak256(abi.encode(address(vault), a));
        (bytes memory pk, bytes memory sig) = _sign(name, auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl()));
        vm.prank(employer);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), ""));
    }

    /// The same action submitted by someone else: the employer's ECDSA half travels as a signature in calldata.
    function _relayedHybrid(string memory name, PayrollVault.Action memory a, address submitter) internal {
        bytes32 h = keccak256(abi.encode(address(vault), a));
        bytes32 d = auth.hybridDigest(employer, address(vault), h, auth.nonceOf(employer), dl());
        (bytes memory pk, bytes memory sig) = _sign(name, d);
        vm.prank(submitter);
        vault.actHybrid(a, MigrationAuthority.Hybrid(pk, sig, dl(), _ecdsa(d)));
    }

    function _ecdsa(bytes32 digest) internal pure returns (bytes memory) {
        uint256 key = uint256(keccak256(abi.encodePacked("employer")));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)));
        return abi.encodePacked(r, s, v);
    }

    function _ecdsaAct(PayrollVault.Action memory a) internal returns (uint256) {
        vm.prank(employer);
        return vault.act(a);
    }

    function _addSchedules(uint32 periods) internal {
        uint256[3] memory amounts = [uint256(3_000e6), 2_000e6, 1_500e6];
        for (uint256 i = 0; i < 3; i++) {
            _ecdsaAct(PayrollVault.Action(PayrollVault.Kind.ADD_SCHEDULE, 0, payees[i], amounts[i], uint64(block.timestamp), periods));
        }
    }

    function _issueSession(uint256 cap, uint64 expiresAt) internal {
        _ecdsaAct(PayrollVault.Action(PayrollVault.Kind.ISSUE_SESSION, 0, agent, cap, expiresAt, 0));
    }

    function _payAll() internal returns (uint256) {
        uint256[] memory ids = new uint256[](3);
        ids[0] = 0;
        ids[1] = 1;
        ids[2] = 2;
        vm.prank(agent);
        return vault.pay(ids);
    }

    function _payeeChange(uint256 id, address to) internal pure returns (PayrollVault.Action memory) {
        return PayrollVault.Action(PayrollVault.Kind.CHANGE_PAYEE, id, to, 0, 0, 0);
    }

    function _simple(PayrollVault.Kind k) internal pure returns (PayrollVault.Action memory) {
        return PayrollVault.Action(k, 0, address(0), 0, 0, 0);
    }
}
