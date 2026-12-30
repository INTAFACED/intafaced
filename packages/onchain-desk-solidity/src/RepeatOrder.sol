// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {
    CowOrder,
    IOrderAccounts,
    IOrderSource,
    IPollErrors,
    IPriceFeed,
    ITokenBalance,
    ITokenDecimals
} from "./CowOrders.sol";

/**
 * A repeated order for CoW Protocol whose lowest price follows the market.
 *
 * It answers one question: which order may trade now? It holds nothing, receives no approval, has no owner and no function that
 * writes. Tokens, price feeds and limits are fixed when it is created.
 *
 * Every part is priced from the last Chainlink prices of a minute BEFORE the part began. That is what keeps the order the same for the
 * whole part: CoW's funding contract pays once per distinct order, so an order that changed with each new price would be paid again.
 * The newest prices decide only whether that order may trade at this moment.
 *
 * `appData` must differ between two orders of one wallet: two parts that are equal in every field are one and the same order to CoW.
 */
contract RepeatOrder is IOrderSource, IPollErrors {
    /// What the customer agrees to. `receiver` is the customer's own wallet.
    struct Terms {
        address sellToken;
        address buyToken;
        address receiver;
        uint256 sellPerPart;
        /// The least any part may bring, whatever Chainlink says. A wrong price can then not give the part away. 0 for none.
        uint256 leastPerPart;
        uint32 parts;
        uint32 firstAt;
        uint32 every;
        uint32 openFor;
        uint16 toleranceBps;
        bytes32 appData;
    }

    struct TokenSetup {
        address token;
        address feed;
        uint32 maxAge;
    }

    struct Source {
        address feed;
        uint32 maxAge;
        uint8 decimals;
    }

    /// One search for a price: where, and how many missing rounds it may still step over.
    struct Search {
        IPriceFeed feed;
        uint80 phase;
        uint256 left;
    }

    error BadSetup(string reason);
    error BalanceChanged(uint256 balance);

    bytes32 private constant ORDER_TYPE = keccak256(
        "Order(address sellToken,address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,uint32 validTo,bytes32 appData,uint256 feeAmount,string kind,bool partiallyFillable,string sellTokenBalance,string buyTokenBalance)"
    );
    bytes32 private constant SELL = keccak256("sell");
    bytes32 private constant ERC20_BALANCE = keccak256("erc20");
    uint256 private constant ONE = 10_000;
    /// All of Chainlink's dollar feeds for the tokens we list use 8 decimals, its feeds in ETH use 18.
    uint8 private constant DOLLAR_FEED_DECIMALS = 8;
    /// Some feeds give a price the time at which it was observed, and publish it seconds later. A price from the last minute before a
    /// part could therefore still appear during it, and make a second order. It is left out.
    uint256 private constant SETTLED = 60;
    /// Missing rounds one search steps over. A feed with more gaps than this has no price.
    uint256 private constant MOST_MISSING = 128;

    IOrderAccounts public immutable ACCOUNTS;
    /// The longest a part may stay open, in seconds.
    uint32 public immutable MAX_OPEN_FOR;
    uint16 public immutable MAX_TOLERANCE_BPS;
    /// Written in the constructor only.
    mapping(address token => Source) public sources;

    constructor(IOrderAccounts accounts, uint32 maxOpenFor, uint16 maxToleranceBps, TokenSetup[] memory tokens) {
        if (address(accounts).code.length == 0) revert BadSetup("accounts");
        if (maxOpenFor == 0) revert BadSetup("maxOpenFor");
        if (maxToleranceBps == 0 || uint256(maxToleranceBps) * 2 >= ONE) revert BadSetup("maxTolerance");
        if (tokens.length < 2) revert BadSetup("tokens");
        ACCOUNTS = accounts;
        MAX_OPEN_FOR = maxOpenFor;
        MAX_TOLERANCE_BPS = maxToleranceBps;
        for (uint256 i = 0; i < tokens.length; i++) {
            TokenSetup memory t = tokens[i];
            if (sources[t.token].feed != address(0)) revert BadSetup("token twice");
            if (t.maxAge == 0) revert BadSetup("maxAge");
            if (IPriceFeed(t.feed).decimals() != DOLLAR_FEED_DECIMALS) revert BadSetup("not a dollar feed");
            uint8 decimals = ITokenDecimals(t.token).decimals();
            if (decimals > 18) revert BadSetup("token decimals");
            sources[t.token] = Source({feed: t.feed, maxAge: t.maxAge, decimals: decimals});
        }
    }

    /// The order that may trade now, or a revert that tells a relay when to ask again.
    function getTradeableOrder(address owner, address, bytes32, bytes calldata staticInput, bytes calldata)
        public
        view
        returns (CowOrder memory)
    {
        Terms memory t = abi.decode(staticInput, (Terms));
        _check(owner, t);

        if (block.timestamp < t.firstAt) revert PollTryAtEpoch(t.firstAt, "not started");
        uint256 part = (block.timestamp - t.firstAt) / t.every;
        if (part >= t.parts) revert PollNever("finished");
        uint256 start = uint256(t.firstAt) + part * t.every;
        if (block.timestamp >= start + t.openFor) _skip(t, part, "between parts");
        uint256 least = _least(t, part, start);
        _checkNow(t, least);

        return CowOrder({
            sellToken: t.sellToken,
            buyToken: t.buyToken,
            receiver: t.receiver,
            sellAmount: t.sellPerPart,
            buyAmount: least,
            validTo: uint32(start + t.openFor - 1),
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

    /**
     * Passes only while `account` holds exactly this much. It goes in front of a transfer out of an order account, in the same
     * transaction: an amount that was worked out earlier could by now be the money of an order made since.
     */
    function requireBalance(ITokenBalance token, address account, uint256 units) external view {
        uint256 balance = token.balanceOf(account);
        if (balance != units) revert BalanceChanged(balance);
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == IOrderSource.getTradeableOrder.selector || id == this.supportsInterface.selector;
    }

    function _check(address owner, Terms memory t) private view {
        if (t.sellToken == t.buyToken) revert OrderNotValid("same token");
        if (sources[t.sellToken].feed == address(0) || sources[t.buyToken].feed == address(0)) {
            revert OrderNotValid("token not listed");
        }
        // An amount that fits here cannot overflow the price calculation.
        if (t.sellPerPart == 0 || t.sellPerPart > type(uint112).max) revert OrderNotValid("amount");
        if (t.parts == 0 || t.firstAt <= SETTLED) revert OrderNotValid("schedule");
        if (t.openFor == 0 || t.openFor > t.every || t.openFor > MAX_OPEN_FOR) revert OrderNotValid("open time");
        if (uint256(t.firstAt) + uint256(t.every) * t.parts > type(uint32).max) revert OrderNotValid("too long");
        if (t.toleranceBps > MAX_TOLERANCE_BPS) revert OrderNotValid("tolerance");
        if (t.receiver == address(0) || ACCOUNTS.proxyOf(t.receiver) != owner) revert OrderNotValid("receiver");
    }

    /// This part cannot trade. The next one may.
    function _skip(Terms memory t, uint256 part, string memory reason) private pure {
        if (part + 1 >= t.parts) revert PollNever(reason);
        revert PollTryAtEpoch(uint256(t.firstAt) + (part + 1) * t.every, reason);
    }

    /// The least the part must bring: its value at the two prices, less the tolerance, rounded up, or what the customer set if more.
    function _least(Terms memory t, uint256 part, uint256 start) private view returns (uint256 least) {
        Source memory sell = sources[t.sellToken];
        Source memory buy = sources[t.buyToken];
        uint256 sellPrice = _priceBefore(sell, start - SETTLED);
        uint256 buyPrice = _priceBefore(buy, start - SETTLED);
        if (sellPrice == 0 || buyPrice == 0) _skip(t, part, "no fresh price");
        least = _worth(t, sell, buy, sellPrice, buyPrice, ONE - t.toleranceBps);
        // A part so small that it is worth less than one unit would be given away.
        if (least == 0) revert OrderNotValid("amount too small");
        if (least < t.leastPerPart) least = t.leastPerPart;
    }

    /// The order was priced when the part began. If the market has since moved by more than the tolerance once more, against the
    /// customer, it waits: the same order may trade again as soon as the price is back.
    function _checkNow(Terms memory t, uint256 least) private view {
        Source memory sell = sources[t.sellToken];
        Source memory buy = sources[t.buyToken];
        uint256 sellPrice = _priceNow(sell);
        uint256 buyPrice = _priceNow(buy);
        if (sellPrice == 0 || buyPrice == 0) revert PollTryNextBlock("no fresh price now");
        if (least < _worth(t, sell, buy, sellPrice, buyPrice, ONE - 2 * uint256(t.toleranceBps))) {
            revert PollTryNextBlock("the market moved");
        }
    }

    /// A share of what the part is worth, rounded up. 0 when that is less than one unit.
    function _worth(Terms memory t, Source memory sell, Source memory buy, uint256 sellPrice, uint256 buyPrice, uint256 share)
        private
        pure
        returns (uint256)
    {
        uint256 above = t.sellPerPart * sellPrice * 10 ** buy.decimals * share;
        uint256 below = buyPrice * 10 ** sell.decimals * ONE;
        return above < below ? 0 : (above + below - 1) / below;
    }

    function _priceNow(Source memory source) private view returns (uint256) {
        (, int256 answer, uint256 at) = _latest(IPriceFeed(source.feed));
        if (at > block.timestamp || block.timestamp - at > source.maxAge) return 0;
        return _sane(answer);
    }

    function _sane(int256 answer) private pure returns (uint256) {
        return answer <= 0 || uint256(answer) > type(uint64).max ? 0 : uint256(answer);
    }

    /**
     * The last price published before `time`, or 0 if there is none, it is too old or it makes no sense.
     *
     * Chainlink numbers its rounds upwards within a phase, so the round is found by stepping back in growing steps and then halving.
     * A number can be missing: it says nothing about time, so the next one below it is asked. After too many of them there is no price,
     * and never another one: a part has one order or none.
     * Rounds from before the current phase are not looked at: such a part is skipped. A feed that fails counts as having no price,
     * because a relay would drop the whole order on an error it does not know.
     */
    function _priceBefore(Source memory source, uint256 time) private view returns (uint256) {
        IPriceFeed feed = IPriceFeed(source.feed);
        // Chainlink can put another feed behind the same address. One that counts in other units would misprice everything.
        if (_decimals(feed) != DOLLAR_FEED_DECIMALS) return 0;
        (uint80 latest, int256 answer, uint256 at) = _latest(feed);
        if (at >= time) {
            Search memory search = Search({feed: feed, phase: (latest >> 64) << 64, left: MOST_MISSING});
            // Every round from `after_` on is not before `time`. Up to `before`, the last one before it is the one we hold.
            uint256 after_ = uint64(latest);
            uint256 before = after_;
            for (uint256 step = 1; at >= time; step *= 2) {
                if (before <= 1) return 0;
                after_ = before;
                // None down there leaves the ones in between, which the halving looks through.
                (before, answer, at) = _roundUpTo(search, before > step ? before - step : 1, 0);
                if (search.left == 0) return 0;
            }
            while (after_ - before > 1) {
                uint256 middle = (before + after_) / 2;
                (uint256 found, int256 foundAnswer, uint256 foundAt) = _roundUpTo(search, middle, before);
                if (search.left == 0) return 0;
                if (foundAt >= time) {
                    after_ = found;
                    continue;
                }
                before = middle;
                if (foundAt != 0) (answer, at) = (foundAnswer, foundAt);
            }
        }
        if (at == 0 || time - at > source.maxAge) return 0;
        return _sane(answer);
    }

    /// The newest round that exists from `number` down to just above `floor`. `at` is 0 when there is none, or when too many are missing.
    function _roundUpTo(Search memory search, uint256 number, uint256 floor)
        private
        view
        returns (uint256, int256 answer, uint256 at)
    {
        for (; number > floor && search.left > 0; number--) {
            (answer, at) = _round(search.feed, search.phase, number);
            if (at != 0) return (number, answer, at);
            search.left--;
        }
        return (floor, 0, 0);
    }

    function _decimals(IPriceFeed feed) private view returns (uint8) {
        try feed.decimals() returns (uint8 decimals) {
            return decimals;
        } catch {
            return 0;
        }
    }

    function _latest(IPriceFeed feed) private view returns (uint80, int256, uint256) {
        try feed.latestRoundData() returns (uint80 id, int256 answer, uint256, uint256 at, uint80) {
            return (id, answer, at);
        } catch {
            return (0, 0, 0);
        }
    }

    function _round(IPriceFeed feed, uint80 phase, uint256 number) private view returns (int256, uint256) {
        try feed.getRoundData(phase | uint80(number)) returns (uint80, int256 answer, uint256, uint256 at, uint80) {
            return (answer, at);
        } catch {
            return (0, 0);
        }
    }
}
