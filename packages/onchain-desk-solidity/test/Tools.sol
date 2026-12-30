// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface Vm {
    function warp(uint256 time) external;
    function assume(bool condition) external pure;
    function expectRevert(bytes calldata data) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert() external;
}

/// Foundry's cheat codes, declared here so that no library has to be copied in.
abstract contract Tools {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function same(uint256 a, uint256 b, string memory what) internal pure {
        require(a == b, what);
    }

    function between(uint256 x, uint256 low, uint256 high) internal pure returns (uint256) {
        return low + x % (high - low + 1);
    }
}

contract Token {
    uint8 public decimals;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }
}

/// Chainlink's numbering: the phase in the upper bits, rounds from 1 within it.
contract Feed {
    struct Round {
        int256 answer;
        uint256 at;
    }

    uint8 public decimals = 8;
    uint80 public phase = 1;
    mapping(uint80 => Round[]) private rounds;
    bool public broken;
    mapping(uint256 number => bool) public missing;

    function setDecimals(uint8 d) external {
        decimals = d;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function setMissing(uint256 number) external {
        missing[number] = true;
    }

    function push(int256 answer, uint256 at) external {
        rounds[phase].push(Round(answer, at));
    }

    function nextPhase() external {
        phase++;
    }

    function count() external view returns (uint256) {
        return rounds[phase].length;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken && rounds[phase].length > 0, "No data present");
        return getRoundData((phase << 64) | uint80(rounds[phase].length));
    }

    function getRoundData(uint80 id) public view returns (uint80, int256, uint256, uint256, uint80) {
        uint256 number = uint64(id);
        Round[] storage list = rounds[id >> 64];
        require(!broken && number > 0 && number <= list.length && !missing[number], "No data present");
        Round storage r = list[number - 1];
        return (id, r.answer, r.at, r.at, id);
    }

    /// The slow, obvious way to find the price, to compare with.
    function lastBefore(uint256 time) external view returns (int256 answer, uint256 at) {
        Round[] storage list = rounds[phase];
        for (uint256 i = 0; i < list.length; i++) {
            if (list[i].at < time && !missing[i + 1]) (answer, at) = (list[i].answer, list[i].at);
        }
    }
}

contract Accounts {
    function proxyOf(address wallet) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("account", wallet)))));
    }
}
