// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// The shapes CoW Protocol's deployed contracts expect, written from their published ABI. No code is copied.

/// A CoW order, field for field as the settlement contract hashes it.
struct CowOrder {
    address sellToken;
    address buyToken;
    address receiver;
    uint256 sellAmount;
    uint256 buyAmount;
    uint32 validTo;
    bytes32 appData;
    uint256 feeAmount;
    bytes32 kind;
    bool partiallyFillable;
    bytes32 sellTokenBalance;
    bytes32 buyTokenBalance;
}

/// The answers a relay understands. Anything else makes it drop the order.
interface IPollErrors {
    error OrderNotValid(string reason);
    error PollTryNextBlock(string reason);
    error PollTryAtBlock(uint256 blockNumber, string reason);
    error PollTryAtEpoch(uint256 timestamp, string reason);
    error PollNever(string reason);
}

interface IOrderSource {
    function getTradeableOrder(
        address owner,
        address sender,
        bytes32 ctx,
        bytes calldata staticInput,
        bytes calldata offchainInput
    ) external view returns (CowOrder memory);
}

/// CoW's factory of order accounts. The address follows from the wallet alone, so it cannot be registered falsely.
interface IOrderAccounts {
    function proxyOf(address wallet) external view returns (address);
}

interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
    function getRoundData(uint80 roundId)
        external
        view
        returns (uint80 id, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

interface ITokenDecimals {
    function decimals() external view returns (uint8);
}

interface ITokenBalance {
    function balanceOf(address owner) external view returns (uint256);
}
