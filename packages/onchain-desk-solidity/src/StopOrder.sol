// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CowOrder, IOrderSource, IPollErrors, IPriceFeed} from "./CowOrders.sol";
import {RepeatOrder} from "./RepeatOrder.sol";

/**
 * A stop order for CoW Protocol: it sells once the price is at or below a trigger, for no less than an agreed amount.
 *
 * It answers one question: may this order trade now? It holds nothing, receives no approval, has no owner and no function that writes.
 * Which tokens it knows, which feed prices each of them and how old that price may be, it reads from our contract for repeated orders,
 * where nothing can change them. Each feed has its own age: one that reports every hour isn't believed for a day because the other one
 * reports once a day.
 *
 * The order is the same from its first second to its last, so it can trade only once.
 */
contract StopOrder is IOrderSource, IPollErrors {
    /// What the customer agrees to. `receiver` is the customer's own wallet.
    struct Terms {
        address sellToken;
        address buyToken;
        address receiver;
        uint256 sellAmount;
        /// The least it may bring. Below it nothing trades, however far the price fell.
        uint256 leastAmount;
        /// Bought tokens for one sold token, with 18 decimals.
        uint256 trigger;
        /// The last second at which it can trade.
        uint32 validTo;
        bytes32 appData;
    }

    bytes32 private constant ORDER_TYPE = keccak256(
        "Order(address sellToken,address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,uint32 validTo,bytes32 appData,uint256 feeAmount,string kind,bool partiallyFillable,string sellTokenBalance,string buyTokenBalance)"
    );
    bytes32 private constant SELL = keccak256("sell");
    bytes32 private constant ERC20_BALANCE = keccak256("erc20");
    /// All of Chainlink's dollar feeds for the tokens we list use 8 decimals, its feeds in ETH use 18.
    uint8 private constant DOLLAR_FEED_DECIMALS = 8;

    RepeatOrder public immutable REPEAT;

    constructor(RepeatOrder repeat) {
        // Reverts when no such contract is there.
        repeat.ACCOUNTS();
        REPEAT = repeat;
    }

    /// The order, or a revert that tells a relay when to ask again.
    function getTradeableOrder(address owner, address, bytes32, bytes calldata staticInput, bytes calldata)
        public
        view
        returns (CowOrder memory)
    {
        Terms memory t = abi.decode(staticInput, (Terms));
        if (t.sellToken == t.buyToken) revert OrderNotValid("same token");
        if (t.sellAmount == 0 || t.sellAmount > type(uint112).max) revert OrderNotValid("amount");
        if (t.leastAmount == 0 || t.leastAmount > type(uint112).max) revert OrderNotValid("least amount");
        // Together with a price that fits into 64 bits it cannot overflow.
        if (t.trigger == 0 || t.trigger > type(uint128).max) revert OrderNotValid("trigger");
        if (t.receiver == address(0) || REPEAT.ACCOUNTS().proxyOf(t.receiver) != owner) revert OrderNotValid("receiver");
        if (block.timestamp > t.validTo) revert PollNever("ran out");

        uint256 sellPrice = _priceNow(t.sellToken);
        uint256 buyPrice = _priceNow(t.buyToken);
        if (sellPrice == 0 || buyPrice == 0) revert PollTryNextBlock("no fresh price now");
        if (sellPrice * 1e18 > t.trigger * buyPrice) revert PollTryNextBlock("above the trigger");

        return CowOrder({
            sellToken: t.sellToken,
            buyToken: t.buyToken,
            receiver: t.receiver,
            sellAmount: t.sellAmount,
            buyAmount: t.leastAmount,
            validTo: t.validTo,
            appData: t.appData,
            feeAmount: 0,
            kind: SELL,
            partiallyFillable: false,
            sellTokenBalance: ERC20_BALANCE,
            buyTokenBalance: ERC20_BALANCE
        });
    }

    /// Called while a trade settles: passes only for the very order that `getTradeableOrder` gives.
    function verify(
        address owner,
        address sender,
        bytes32 hash,
        bytes32 domainSeparator,
        bytes32 ctx,
        bytes calldata staticInput,
        bytes calldata offchainInput,
        CowOrder calldata
    ) external view {
        CowOrder memory order = getTradeableOrder(owner, sender, ctx, staticInput, offchainInput);
        bytes32 expected =
            keccak256(abi.encodePacked(hex"1901", domainSeparator, keccak256(abi.encode(ORDER_TYPE, order))));
        if (hash != expected) revert OrderNotValid("another order");
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == IOrderSource.getTradeableOrder.selector || id == this.supportsInterface.selector;
    }

    /// The newest price of a token, or 0 if there is none, it is older than its own feed may be, or it makes no sense.
    function _priceNow(address token) private view returns (uint256) {
        (address feed, uint32 maxAge,) = REPEAT.sources(token);
        if (feed == address(0)) revert OrderNotValid("token not listed");
        // Chainlink can put another feed behind the same address. One that counts in other units would sell at the wrong moment.
        try IPriceFeed(feed).decimals() returns (uint8 decimals) {
            if (decimals != DOLLAR_FEED_DECIMALS) return 0;
        } catch {
            return 0;
        }
        try IPriceFeed(feed).latestRoundData() returns (uint80, int256 answer, uint256, uint256 at, uint80) {
            if (at > block.timestamp || block.timestamp - at > maxAge) return 0;
            return answer <= 0 || uint256(answer) > type(uint64).max ? 0 : uint256(answer);
        } catch {
            return 0;
        }
    }
}
