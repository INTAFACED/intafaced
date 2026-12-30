// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// LOCAL CHAIN ONLY. A price feed with Chainlink's numbering whose prices anybody may set.
contract TestFeed {
    struct Round {
        int256 answer;
        uint256 at;
    }

    uint8 public constant decimals = 8;
    uint80 private constant PHASE = 1 << 64;
    Round[] private rounds;

    function push(int256 answer) external {
        rounds.push(Round(answer, block.timestamp));
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return getRoundData(PHASE | uint80(rounds.length));
    }

    function getRoundData(uint80 id) public view returns (uint80, int256, uint256, uint256, uint80) {
        uint256 number = uint64(id);
        require(id >> 64 == 1 && number > 0 && number <= rounds.length, "No data present");
        Round storage r = rounds[number - 1];
        return (id, r.answer, r.at, r.at, id);
    }
}
