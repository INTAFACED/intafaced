// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title PracticePrice
/// @notice PRACTICE ONLY: what a dollar coin trades at, in the words of a real price feed (Chainlink's `AggregatorV3Interface`). On a practice network there
///         is no market, so somebody has to say it. Anybody can, because the dollars there are worth nothing: whoever says nonsense makes savings wait.
contract PracticePrice {
    uint8 public constant decimals = 8;
    int256 private _price;
    uint256 private _at;

    error NetworkRefused(uint256 chainId);

    constructor() {
        if (block.chainid != 84532 && block.chainid != 31337) revert NetworkRefused(block.chainid);
    }

    function say(int256 price) external {
        (_price, _at) = (price, block.timestamp);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, _price, _at, _at, 1);
    }
}
