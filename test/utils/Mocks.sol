// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Fast stand-in for the ML-DSA-65 verifier, for fuzz and invariant runs only. Same calldata layout
/// (pk 1952 || sig 3309 || msg); accepts iff the first 32 bytes of sig equal keccak256(pk || msg).
contract MockMlDsa {
    fallback(bytes calldata data) external returns (bytes memory) {
        if (data.length < 5261) return abi.encode(uint256(0));
        bytes32 want = keccak256(abi.encodePacked(data[0:1952], data[5261:]));
        return abi.encode(bytes32(data[1952:1984]) == want ? uint256(1) : uint256(0));
    }
}

contract MockToken {
    string public constant symbol = "tUSD8";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    uint256 public totalSupply;

    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address, address, uint256) external pure returns (bool) {
        revert("not used");
    }
}
