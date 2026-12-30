// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CowOrder, IOrderAccounts, IPollErrors, ITokenBalance} from "../src/CowOrders.sol";
import {RepeatOrder} from "../src/RepeatOrder.sol";
import {Accounts, Feed, Token, Tools} from "./Tools.sol";

contract Purse {
    function balanceOf(address) external pure returns (uint256) {
        return 100;
    }
}

contract RepeatOrderTest is Tools, IPollErrors {
    uint32 constant START = 1_800_000_000;
    /// Prices from here on do not count for the part that begins at START.
    uint32 constant CUT = START - 60;
    uint32 constant DAY = 1 days;
    uint32 constant HOUR = 1 hours;
    uint32 constant ETH_AGE = 2 hours;
    uint32 constant USD_AGE = 25 hours;
    bytes32 constant DOMAIN = keccak256("domain");
    address constant ALICE = address(0xA11CE);
    address constant MALLORY = address(0xBAD);

    Accounts accounts = new Accounts();
    Token usdc = new Token(6);
    Token weth = new Token(18);
    Token other = new Token(18);
    Feed usdFeed = new Feed();
    Feed ethFeed = new Feed();
    RepeatOrder orders;

    function setUp() public {
        orders = new RepeatOrder(IOrderAccounts(address(accounts)), HOUR, 500, setup());
        usdFeed.push(1e8, START - 10 hours);
        ethFeed.push(2_000e8, CUT - 10);
    }

    function setup() internal view returns (RepeatOrder.TokenSetup[] memory list) {
        list = new RepeatOrder.TokenSetup[](2);
        list[0] = RepeatOrder.TokenSetup(address(usdc), address(usdFeed), USD_AGE);
        list[1] = RepeatOrder.TokenSetup(address(weth), address(ethFeed), ETH_AGE);
    }

    /// 100 USDC into WETH every day, four times, open for an hour, at most 1% under the market.
    function terms() internal view returns (RepeatOrder.Terms memory) {
        return RepeatOrder.Terms({
            sellToken: address(usdc),
            buyToken: address(weth),
            receiver: ALICE,
            sellPerPart: 100e6,
            leastPerPart: 0,
            parts: 4,
            firstAt: START,
            every: DAY,
            openFor: HOUR,
            toleranceBps: 100,
            appData: keccak256("app data")
        });
    }

    function account(address wallet) internal view returns (address) {
        return accounts.proxyOf(wallet);
    }

    function ask(RepeatOrder.Terms memory t) internal view returns (CowOrder memory) {
        return orders.getTradeableOrder(account(t.receiver), address(this), 0, abi.encode(t), "");
    }

    function askFor(address owner, RepeatOrder.Terms memory t) external view returns (CowOrder memory) {
        return orders.getTradeableOrder(owner, address(this), 0, abi.encode(t), "");
    }

    function refuses(RepeatOrder.Terms memory t, bytes memory error) internal {
        address owner = account(t.receiver);
        vm.expectRevert(error);
        orders.getTradeableOrder(owner, address(this), 0, abi.encode(t), "");
    }

    function invalid(string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(OrderNotValid.selector, reason);
    }

    function later(uint256 at, string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(PollTryAtEpoch.selector, at, reason);
    }

    function never(string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(PollNever.selector, reason);
    }

    function digest(CowOrder memory o) internal pure returns (bytes32) {
        bytes32 orderType = 0xd5a25ba2e97094ad7d83dc28a6572da797d6b3e7fc6663bd93efb789fc17e489;
        return keccak256(abi.encodePacked(hex"1901", DOMAIN, keccak256(abi.encode(orderType, o))));
    }

    // ------------------------------------------------------------------ what a normal part looks like

    function test_a_part_is_the_agreed_amount_at_the_market_less_the_tolerance() public {
        vm.warp(START);
        CowOrder memory o = ask(terms());
        require(o.sellToken == address(usdc) && o.buyToken == address(weth) && o.receiver == ALICE, "tokens and receiver");
        same(o.sellAmount, 100e6, "sells the part");
        same(o.buyAmount, 0.0495 ether, "100 USDC at 2000 is 0.05 WETH, less 1%");
        same(o.validTo, START + HOUR - 1, "ends with the part");
        same(o.feeAmount, 0, "no fee field");
        require(!o.partiallyFillable, "all or nothing");
        require(o.kind == keccak256("sell") && o.sellTokenBalance == keccak256("erc20") && o.buyTokenBalance == keccak256("erc20"), "plain");
        require(o.appData == keccak256("app data"), "app data");
    }

    function test_selling_works_the_other_way_round() public {
        vm.warp(START);
        RepeatOrder.Terms memory t = terms();
        (t.sellToken, t.buyToken, t.sellPerPart) = (address(weth), address(usdc), 0.05 ether);
        same(ask(t).buyAmount, 99e6, "0.05 WETH is 100 USDC, less 1%");
    }

    function test_a_dollar_token_below_a_dollar_buys_less() public {
        usdFeed.push(0.9e8, CUT - 5);
        vm.warp(START);
        same(ask(terms()).buyAmount, 0.04455 ether, "the peg is not assumed");
    }

    function test_the_guard_follows_the_market_from_part_to_part() public {
        vm.warp(START);
        uint256 first = ask(terms()).buyAmount;
        usdFeed.push(1e8, START + DAY - 100);
        ethFeed.push(4_000e8, START + DAY - 70);
        vm.warp(START + DAY);
        same(ask(terms()).buyAmount, first / 2, "twice the price, half the amount");
    }

    // ------------------------------------------------------------------ taking money: another receiver

    function test_only_the_wallet_that_owns_the_account_is_paid() public {
        vm.warp(START);
        RepeatOrder.Terms memory t = terms();
        t.receiver = MALLORY;
        address alices = account(ALICE);
        vm.expectRevert(invalid("receiver"));
        this.askFor(alices, t);
    }

    function test_the_account_itself_or_nobody_is_not_a_receiver() public {
        vm.warp(START);
        RepeatOrder.Terms memory t = terms();
        address alices = account(ALICE);
        t.receiver = address(0);
        vm.expectRevert(invalid("receiver"));
        this.askFor(alices, t);
        t.receiver = alices;
        vm.expectRevert(invalid("receiver"));
        this.askFor(alices, t);
    }

    function testFuzz_no_order_for_anybody_else(address owner, address receiver) public {
        vm.assume(owner != account(receiver));
        vm.warp(START);
        RepeatOrder.Terms memory t = terms();
        t.receiver = receiver;
        vm.expectRevert(invalid("receiver"));
        this.askFor(owner, t);
    }

    // ------------------------------------------------------------------ taking money: a changed order while it settles

    function check(CowOrder memory o, RepeatOrder.Terms memory t) external view {
        orders.verify(account(t.receiver), address(this), digest(o), DOMAIN, 0, abi.encode(t), "", o);
    }

    function test_the_order_itself_settles() public {
        vm.warp(START + 30 minutes);
        this.check(ask(terms()), terms());
    }

    function test_no_field_can_be_changed() public {
        vm.warp(START);
        for (uint256 i = 0; i < 12; i++) {
            CowOrder memory o = ask(terms());
            if (i == 0) o.sellToken = address(other);
            if (i == 1) o.buyToken = address(other);
            if (i == 2) o.receiver = MALLORY;
            if (i == 3) o.sellAmount += 1;
            if (i == 4) o.buyAmount -= 1;
            if (i == 5) o.validTo += 1;
            if (i == 6) o.appData = 0;
            if (i == 7) o.feeAmount = 1;
            if (i == 8) o.kind = keccak256("buy");
            if (i == 9) o.partiallyFillable = true;
            if (i == 10) o.sellTokenBalance = keccak256("internal");
            if (i == 11) o.buyTokenBalance = keccak256("internal");
            vm.expectRevert(invalid("another order"));
            this.check(o, terms());
        }
    }

    function test_a_foreign_domain_is_refused() public {
        vm.warp(START);
        CowOrder memory o = ask(terms());
        address owner = account(ALICE);
        bytes32 hash = digest(o);
        vm.expectRevert(invalid("another order"));
        orders.verify(owner, address(this), hash, keccak256("another chain"), 0, abi.encode(terms()), "", o);
    }

    function test_yesterdays_order_does_not_settle_today() public {
        vm.warp(START);
        CowOrder memory o = ask(terms());
        usdFeed.push(1e8, START + DAY - 100);
        ethFeed.push(2_000e8, START + DAY - 70);
        vm.warp(START + DAY);
        vm.expectRevert(invalid("another order"));
        this.check(o, terms());
    }

    function test_nothing_settles_after_the_part_closed() public {
        vm.warp(START);
        CowOrder memory o = ask(terms());
        vm.warp(START + HOUR);
        vm.expectRevert(later(START + DAY, "between parts"));
        this.check(o, terms());
    }

    // ------------------------------------------------------------------ taking money: the same part twice

    function test_new_prices_during_a_part_do_not_change_its_order() public {
        vm.warp(START);
        bytes32 first = digest(ask(terms()));
        // Prices from the last minute before the part, and from the very second it begins, come too late to count.
        for (uint256 i = 0; i <= 60; i += 10) {
            ethFeed.push(int256(2_001e8 + i * 1e8), CUT + i);
            require(digest(ask(terms())) == first, "too late to count");
        }
        for (uint256 i = 1; i < 60; i++) {
            vm.warp(START + i * 60);
            ethFeed.push(int256(2_000e8 + i * 10e8), START + i * 60);
            if (i % 7 == 0) usdFeed.push(0.99e8, START + i * 60);
            require(digest(ask(terms())) == first, "changed during the part");
        }
    }

    // ------------------------------------------------------------------ taking money: the market moves while the part is open

    function test_the_order_waits_while_the_market_is_against_the_customer_and_comes_back_the_same() public {
        vm.warp(START);
        bytes32 first = digest(ask(terms()));
        vm.warp(START + 10 minutes);
        // 0.0495 WETH was the least. At 1981 a customer who gives up 2% should get 0.04947, at 1979 more than 0.0495.
        ethFeed.push(1_981e8, START + 10 minutes);
        require(digest(ask(terms())) == first, "within the tolerance once more");
        ethFeed.push(1_979e8, START + 10 minutes);
        bytes memory waits = abi.encodeWithSelector(PollTryNextBlock.selector, "the market moved");
        refuses(terms(), waits);
        CowOrder memory o;
        vm.expectRevert(waits);
        this.check(o, terms());
        ethFeed.push(2_100e8, START + 11 minutes);
        vm.warp(START + 11 minutes);
        require(digest(ask(terms())) == first, "the same order again");
    }

    function test_the_order_waits_while_there_is_no_fresh_price() public {
        vm.warp(CUT - 10 + ETH_AGE);
        RepeatOrder.Terms memory t = terms();
        (t.firstAt, t.openFor) = (uint32(CUT - 10 + ETH_AGE - 30 minutes), HOUR);
        ask(t);
        vm.warp(CUT - 10 + ETH_AGE + 1);
        refuses(t, abi.encodeWithSelector(PollTryNextBlock.selector, "no fresh price now"));
        ethFeed.push(2_000e8, block.timestamp);
        ask(t);
        ethFeed.push(-1, block.timestamp);
        refuses(t, abi.encodeWithSelector(PollTryNextBlock.selector, "no fresh price now"));
        ethFeed.setBroken(true);
        refuses(t, later(uint256(t.firstAt) + DAY, "no fresh price"));
    }

    // ------------------------------------------------------------------ taking money: Chainlink is wrong

    function test_a_wrong_price_cannot_give_the_part_away() public {
        RepeatOrder.Terms memory t = terms();
        (t.sellToken, t.buyToken, t.sellPerPart) = (address(weth), address(usdc), 1 ether);
        ethFeed.push(1e8, CUT - 1);
        vm.warp(START);
        same(ask(t).buyAmount, 0.99e6, "without a least amount: a dollar for one ETH");
        t.leastPerPart = 1_000e6;
        same(ask(t).buyAmount, 1_000e6, "never less than the customer said");
        ethFeed.push(2_000e8, CUT - 1);
        same(ask(t).buyAmount, 1_980e6, "the market when that is more");
    }

    function test_a_feed_that_counts_in_other_units_since_skips_the_part() public {
        vm.warp(START);
        ask(terms());
        ethFeed.setDecimals(6);
        refuses(terms(), later(START + DAY, "no fresh price"));
        ethFeed.setDecimals(8);
        ask(terms());
    }

    function test_a_price_from_the_future_waits_and_never_breaks_the_order() public {
        vm.warp(START);
        ethFeed.push(2_000e8, START + 1);
        refuses(terms(), abi.encodeWithSelector(PollTryNextBlock.selector, "no fresh price now"));
        ethFeed.push(2_000e8, type(uint256).max);
        refuses(terms(), abi.encodeWithSelector(PollTryNextBlock.selector, "no fresh price now"));
        ethFeed.push(2_000e8, START);
        ask(terms());
    }

    function test_the_balance_check_passes_only_for_the_exact_balance() public {
        ITokenBalance token = ITokenBalance(address(new Purse()));
        orders.requireBalance(token, ALICE, 100);
        for (uint256 wrong = 99; wrong <= 101; wrong += 2) {
            vm.expectRevert(abi.encodeWithSelector(RepeatOrder.BalanceChanged.selector, 100));
            orders.requireBalance(token, ALICE, wrong);
        }
    }

    function testFuzz_never_less_than_the_customer_set(uint256 price, uint256 now_, uint256 least) public {
        RepeatOrder.Terms memory t = terms();
        t.leastPerPart = least;
        ethFeed.push(int256(between(price, 1, type(uint64).max)), CUT - 1);
        ethFeed.push(int256(between(now_, 1, type(uint64).max)), START);
        vm.warp(START);
        try this.askFor(account(ALICE), t) returns (CowOrder memory o) {
            require(o.buyAmount >= least && o.buyAmount > 0, "less");
        } catch {}
    }

    /// Any history, any prices after the start: one part, one order. The price is the one a slow search finds.
    function testFuzz_one_part_has_one_order(uint256 seed, uint8 history, uint8 during) public {
        uint256 at = CUT - uint256(history) * 40 - 20;
        for (uint256 i = 0; i <= history; i++) {
            seed = uint256(keccak256(abi.encode(seed)));
            ethFeed.push(int256(between(seed, 1, 100_000e8)), at);
            at += between(seed >> 128, 0, 40);
            if (at >= CUT) at = CUT - 1;
        }
        (int256 expected,) = ethFeed.lastBefore(CUT);
        vm.warp(START);
        CowOrder memory first = ask(terms());
        bytes32 firstDigest = digest(first);
        uint256 top = 100e6 * 1e8 * 1e18 * 9_900;
        uint256 bottom = uint256(expected) * 1e6 * 10_000;
        same(first.buyAmount, (top + bottom - 1) / bottom, "the price a slow search finds");

        at = START;
        for (uint256 i = 0; i < during; i++) {
            seed = uint256(keccak256(abi.encode(seed)));
            at += between(seed >> 128, 0, 14);
            vm.warp(at);
            ethFeed.push(int256(between(seed, 1, 100_000e8)), at);
            if (i % 16 == 0) unchanged(firstDigest, first.buyAmount);
        }
        unchanged(firstDigest, first.buyAmount);
    }

    /// The same order, or none for now, and none only when the newest price asks for more.
    function unchanged(bytes32 first, uint256 least) internal {
        (, int256 price,,,) = ethFeed.latestRoundData();
        uint256 top = 100e6 * 1e8 * 1e18 * 9_800;
        uint256 bottom = uint256(price) * 1e6 * 10_000;
        if (least * bottom < top) refuses(terms(), abi.encodeWithSelector(PollTryNextBlock.selector, "the market moved"));
        else require(digest(ask(terms())) == first, "changed");
    }

    /**
     * Known limit, written down in the README: when Chainlink moves a feed to a new phase in the middle of a part, the new phase may
     * give another price for the same moment, and with it a second order for that part.
     */
    function test_a_new_feed_phase_during_a_part_can_give_it_a_second_order() public {
        vm.warp(START + 60);
        bytes32 first = digest(ask(terms()));
        ethFeed.nextPhase();
        ethFeed.push(2_001e8, CUT - 30);
        require(digest(ask(terms())) != first, "another price, another order");
    }

    function test_a_new_feed_phase_without_older_prices_skips_the_part() public {
        ethFeed.nextPhase();
        ethFeed.push(2_001e8, START + 30);
        vm.warp(START + 60);
        refuses(terms(), later(START + DAY, "no fresh price"));
    }

    // ------------------------------------------------------------------ taking money: a bad price

    function test_an_old_price_skips_the_part() public {
        vm.warp(START + DAY);
        // The last ETH price is a day old, and its limit is two hours.
        refuses(terms(), later(START + 2 * DAY, "no fresh price"));
        ethFeed.push(2_000e8, START + DAY + 1);
        refuses(terms(), later(START + 2 * DAY, "no fresh price"));
    }

    function test_the_age_limit_is_exact() public {
        Feed feed = ethFeed;
        feed.nextPhase();
        feed.push(2_000e8, CUT - ETH_AGE);
        feed.push(2_000e8, START);
        vm.warp(START);
        ask(terms());
        feed.nextPhase();
        feed.push(2_000e8, CUT - ETH_AGE - 1);
        feed.push(2_000e8, START);
        refuses(terms(), later(START + DAY, "no fresh price"));
    }

    function test_zero_negative_and_absurd_prices_skip_the_part() public {
        int256[4] memory bad = [int256(0), -1, type(int256).min, int256(uint256(type(uint64).max)) + 1];
        vm.warp(START);
        for (uint256 i = 0; i < bad.length; i++) {
            ethFeed.nextPhase();
            ethFeed.push(bad[i], CUT - 1);
            ethFeed.push(2_000e8, START);
            refuses(terms(), later(START + DAY, "no fresh price"));
        }
    }

    function test_a_failing_feed_skips_the_part_and_does_not_end_the_order() public {
        vm.warp(START);
        ethFeed.setBroken(true);
        refuses(terms(), later(START + DAY, "no fresh price"));
        ethFeed.setBroken(false);
        ask(terms());
        usdFeed.setBroken(true);
        refuses(terms(), later(START + DAY, "no fresh price"));
    }

    function test_a_missing_round_skips_the_part() public {
        ethFeed.push(2_000e8, START + 1);
        ethFeed.setMissing(1);
        vm.warp(START + 2);
        refuses(terms(), later(START + DAY, "no fresh price"));
    }

    /// Catches: a round that is missing taken for an old one, so that the good price before it is never looked for.
    function test_missing_rounds_do_not_hide_the_price_before_them() public {
        ethFeed.push(2_005e8, CUT + 10);
        ethFeed.push(2_010e8, START + 10);
        vm.warp(START + 20);
        bytes32 whole = digest(ask(terms()));
        ethFeed.setMissing(2);
        require(digest(ask(terms())) == whole, "one missing");
        for (uint256 i = 4; i <= 24; i++) {
            ethFeed.push(2_010e8, START + 10 + i);
            ethFeed.setMissing(i - 1);
        }
        vm.warp(START + 40);
        require(digest(ask(terms())) == whole, "a row of them missing");
    }

    /// Catches: a feed full of gaps that costs more gas than anybody gives the question, so that the answer is an error nobody knows.
    function test_a_feed_full_of_gaps_has_no_price_and_says_so_cheaply() public {
        for (uint256 i = 2; i <= 400; i++) {
            ethFeed.push(2_010e8, START);
            if (i < 400) ethFeed.setMissing(i);
        }
        vm.warp(START);
        uint256 before = gasleft();
        refuses(terms(), later(START + DAY, "no fresh price"));
        require(before - gasleft() < 2_500_000, "too expensive");
    }

    /// Any rounds missing, except the newest: the price is still the one a slow search finds.
    function testFuzz_missing_rounds(uint256 seed, uint8 history, uint8 since) public {
        ethFeed.nextPhase();
        uint256 rounds = 1 + uint256(history) % 48;
        uint256 more = 1 + uint256(since) % 48;
        for (uint256 i = 1; i <= rounds + more; i++) {
            seed = uint256(keccak256(abi.encode(seed)));
            ethFeed.push(int256(between(seed, 1_000e8, 1_010e8)), i <= rounds ? CUT - 1 - (rounds - i) * 9 : CUT + i);
            if (i != rounds + more && seed >> 254 != 0) ethFeed.setMissing(i);
        }
        vm.warp(CUT + 200);
        (int256 expected,) = ethFeed.lastBefore(CUT);
        if (expected == 0) return refuses(terms(), later(START + DAY, "no fresh price"));
        uint256 top = 100e6 * 1e8 * 1e18 * 9_900;
        uint256 bottom = uint256(expected) * 1e6 * 10_000;
        same(ask(terms()).buyAmount, (top + bottom - 1) / bottom, "the price a slow search finds");
    }

    function test_the_last_part_without_a_price_ends_the_order() public {
        vm.warp(START + 3 * DAY);
        refuses(terms(), never("no fresh price"));
    }

    /// The guard is never below the value less the tolerance, and never more than one unit above it.
    function testFuzz_the_guard_is_exact(uint256 amount, uint256 sellPrice, uint256 buyPrice, uint256 tolerance, bool selling)
        public
    {
        amount = between(amount, 1, type(uint112).max);
        sellPrice = between(sellPrice, 1, type(uint64).max);
        buyPrice = between(buyPrice, 1, type(uint64).max);
        tolerance = between(tolerance, 0, 500);
        RepeatOrder.Terms memory t = terms();
        if (selling) (t.sellToken, t.buyToken) = (t.buyToken, t.sellToken);
        (Feed sellFeed, Feed buyFeed) = selling ? (ethFeed, usdFeed) : (usdFeed, ethFeed);
        sellFeed.push(int256(sellPrice), CUT - 1);
        buyFeed.push(int256(buyPrice), CUT - 1);
        (t.sellPerPart, t.toleranceBps) = (amount, uint16(tolerance));
        uint256 worth = amount * sellPrice * (selling ? 1e6 : 1e18) * (10_000 - tolerance);
        uint256 unit = buyPrice * (selling ? 1e18 : 1e6) * 10_000;
        vm.warp(START);
        if (worth < unit) {
            refuses(t, invalid("amount too small"));
            return;
        }
        uint256 least = ask(t).buyAmount;
        require(least * unit >= worth, "below the guard");
        require((least - 1) * unit < worth, "above the guard");
    }

    // ------------------------------------------------------------------ taking money: more often than agreed

    function test_parts_open_and_close_on_time() public {
        vm.warp(START - 1);
        refuses(terms(), later(START, "not started"));
        vm.warp(START + HOUR - 1);
        ask(terms());
        vm.warp(START + HOUR);
        refuses(terms(), later(START + DAY, "between parts"));
        vm.warp(START + 3 * DAY + HOUR);
        refuses(terms(), never("between parts"));
        vm.warp(START + 4 * DAY);
        refuses(terms(), never("finished"));
        vm.warp(type(uint32).max);
        refuses(terms(), never("finished"));
    }

    /// Whatever the schedule and the moment: an order only inside an agreed window, and at most `parts` different ones.
    function testFuzz_orders_only_inside_agreed_windows(uint256 parts, uint256 every, uint256 openFor, uint256 when) public {
        RepeatOrder.Terms memory t = terms();
        t.parts = uint32(between(parts, 1, 500));
        t.every = uint32(between(every, 1, 30 days));
        t.openFor = uint32(between(openFor, 1, t.every < HOUR ? t.every : HOUR));
        when = between(when, START - 1 days, START + uint256(t.parts) * t.every + 1 days);
        vm.warp(when);
        ethFeed.push(2_000e8, when - HOUR - 61);
        usdFeed.push(1e8, when - HOUR - 61);
        try this.askFor(account(ALICE), t) returns (CowOrder memory o) {
            require(when >= START, "before the first part");
            uint256 part = (when - START) / t.every;
            require(part < t.parts, "after the last part");
            uint256 from = START + part * t.every;
            require(when < from + t.openFor, "after the window");
            same(o.validTo, from + t.openFor - 1, "valid for this window only");
            same(o.sellAmount, t.sellPerPart, "one part");
        } catch {}
    }

    function test_terms_that_make_no_sense_are_refused() public {
        vm.warp(START);
        RepeatOrder.Terms memory t = terms();
        t.buyToken = address(usdc);
        refuses(t, invalid("same token"));
        t = terms();
        t.buyToken = address(other);
        refuses(t, invalid("token not listed"));
        t = terms();
        t.sellToken = address(other);
        refuses(t, invalid("token not listed"));
        t = terms();
        t.sellPerPart = 0;
        refuses(t, invalid("amount"));
        t.sellPerPart = uint256(type(uint112).max) + 1;
        refuses(t, invalid("amount"));
        t = terms();
        t.parts = 0;
        refuses(t, invalid("schedule"));
        t = terms();
        t.firstAt = 60;
        refuses(t, invalid("schedule"));
        t = terms();
        t.openFor = 0;
        refuses(t, invalid("open time"));
        t.openFor = HOUR + 1;
        refuses(t, invalid("open time"));
        t.openFor = 600;
        t.every = 599;
        refuses(t, invalid("open time"));
        t.every = 0;
        refuses(t, invalid("open time"));
        t = terms();
        t.parts = type(uint32).max;
        refuses(t, invalid("too long"));
        t = terms();
        t.toleranceBps = 501;
        refuses(t, invalid("tolerance"));
    }

    /// Bytes that are not terms never give an order.
    function testFuzz_rubbish_gives_no_order(bytes calldata rubbish, address owner) public {
        vm.warp(START);
        try orders.getTradeableOrder(owner, address(this), 0, rubbish, "") returns (CowOrder memory o) {
            require(accounts.proxyOf(o.receiver) == owner, "an order for somebody else");
        } catch {}
    }

    // ------------------------------------------------------------------ setting up

    function build(uint32 openFor, uint16 tolerance, RepeatOrder.TokenSetup[] memory list) external returns (RepeatOrder) {
        return new RepeatOrder(IOrderAccounts(address(accounts)), openFor, tolerance, list);
    }

    function badSetup(string memory reason) internal {
        vm.expectRevert(abi.encodeWithSelector(RepeatOrder.BadSetup.selector, reason));
    }

    function test_a_wrong_setup_is_refused() public {
        badSetup("maxOpenFor");
        this.build(0, 500, setup());
        badSetup("maxTolerance");
        this.build(HOUR, 0, setup());
        badSetup("maxTolerance");
        this.build(HOUR, 5_000, setup());
        badSetup("tokens");
        this.build(HOUR, 500, new RepeatOrder.TokenSetup[](1));
        RepeatOrder.TokenSetup[] memory list = setup();
        list[1] = list[0];
        badSetup("token twice");
        this.build(HOUR, 500, list);
        list = setup();
        list[0].maxAge = 0;
        badSetup("maxAge");
        this.build(HOUR, 500, list);
        list = setup();
        ethFeed.setDecimals(18);
        badSetup("not a dollar feed");
        this.build(HOUR, 500, list);
        ethFeed.setDecimals(8);
        list[0].token = address(new Token(19));
        badSetup("token decimals");
        this.build(HOUR, 500, list);
        badSetup("accounts");
        new RepeatOrder(IOrderAccounts(address(0)), HOUR, 500, setup());
    }

    function test_it_says_what_it_is() public view {
        require(orders.supportsInterface(0x01ffc9a7), "ERC-165");
        require(orders.supportsInterface(orders.getTradeableOrder.selector), "order source");
        require(!orders.supportsInterface(0xffffffff), "nothing else");
    }

    /// It cannot be sent ETH.
    function test_it_takes_no_ether() public {
        (bool ok,) = address(orders).call{value: 1}("");
        require(!ok, "took ether");
    }
}
