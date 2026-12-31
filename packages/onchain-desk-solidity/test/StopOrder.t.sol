// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CowOrder, IOrderAccounts, IPollErrors} from "../src/CowOrders.sol";
import {RepeatOrder} from "../src/RepeatOrder.sol";
import {StopOrder} from "../src/StopOrder.sol";
import {Accounts, Feed, Token, Tools} from "./Tools.sol";

contract StopOrderTest is Tools, IPollErrors {
    uint32 constant NOW = 1_800_000_000;
    uint32 constant END = NOW + 30 days;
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
    StopOrder stops;

    function setUp() public {
        RepeatOrder.TokenSetup[] memory list = new RepeatOrder.TokenSetup[](2);
        list[0] = RepeatOrder.TokenSetup(address(usdc), address(usdFeed), USD_AGE);
        list[1] = RepeatOrder.TokenSetup(address(weth), address(ethFeed), ETH_AGE);
        stops = new StopOrder(new RepeatOrder(IOrderAccounts(address(accounts)), 1 hours, 500, list));
        vm.warp(NOW);
        usdFeed.push(1e8, NOW - 20 hours);
        ethFeed.push(1_790e8, NOW - 10);
    }

    /// One WETH if it costs 1,800 USDC or less, for at least 1,746.
    function terms() internal view returns (StopOrder.Terms memory) {
        return StopOrder.Terms({
            sellToken: address(weth),
            buyToken: address(usdc),
            receiver: ALICE,
            sellAmount: 1 ether,
            leastAmount: 1_746e6,
            trigger: 1_800e18,
            validTo: END,
            appData: keccak256("app data")
        });
    }

    function ask(StopOrder.Terms memory t) internal view returns (CowOrder memory) {
        return stops.getTradeableOrder(accounts.proxyOf(ALICE), address(this), 0, abi.encode(t), "");
    }

    function refuses(StopOrder.Terms memory t, bytes memory error) internal {
        address owner = accounts.proxyOf(ALICE);
        vm.expectRevert(error);
        stops.getTradeableOrder(owner, address(this), 0, abi.encode(t), "");
    }

    function invalid(string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(OrderNotValid.selector, reason);
    }

    function waits(string memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(PollTryNextBlock.selector, reason);
    }

    // Catches: a stop that sells something else than was agreed, or that pays somebody else.
    function test_at_the_trigger_it_is_the_agreed_order() public view {
        CowOrder memory o = ask(terms());
        require(o.sellToken == address(weth) && o.buyToken == address(usdc) && o.receiver == ALICE, "tokens and receiver");
        same(o.sellAmount, 1 ether, "sells");
        same(o.buyAmount, 1_746e6, "for at least");
        same(o.validTo, END, "until");
        same(o.feeAmount, 0, "no fee field");
        require(!o.partiallyFillable, "all or nothing");
        require(o.kind == keccak256("sell") && o.sellTokenBalance == keccak256("erc20") && o.buyTokenBalance == keccak256("erc20"), "plain");
        require(o.appData == keccak256("app data"), "app data");
    }

    // Catches: a stop that sells above its trigger, or not at it.
    function test_it_waits_above_the_trigger_and_sells_at_it() public {
        ethFeed.push(1_800e8 + 1, NOW);
        refuses(terms(), waits("above the trigger"));
        ethFeed.push(1_800e8, NOW);
        ask(terms());
        // The dollars count as well: at 0.99 for one of them 1,790 dollars are 1,808 of them.
        ethFeed.push(1_790e8, NOW);
        usdFeed.push(0.99e8, NOW);
        refuses(terms(), waits("above the trigger"));
    }

    // Catches: a price of hours ago that sells, because one age holds for both feeds.
    function test_each_price_has_its_own_age() public {
        vm.warp(NOW - 10 + ETH_AGE);
        ask(terms());
        vm.warp(NOW - 10 + ETH_AGE + 1);
        refuses(terms(), waits("no fresh price now"));
        ethFeed.push(1_790e8, NOW + 5 hours);
        vm.warp(NOW + 5 hours);
        ask(terms());
        vm.warp(NOW + 5 hours + 1);
        // The dollar's own day and an hour are over.
        refuses(terms(), waits("no fresh price now"));
        usdFeed.push(1e8, NOW + 5 hours + 1);
        ask(terms());
    }

    // Catches: a feed that fails, lies in another unit or speaks from the future, and a stop that sells on it.
    function test_a_price_that_makes_no_sense_sells_nothing() public {
        int256[4] memory wrong = [int256(0), -1, int256(uint256(type(uint64).max)) + 1, type(int256).max];
        for (uint256 i = 0; i < wrong.length; i++) {
            ethFeed.push(wrong[i], NOW);
            refuses(terms(), waits("no fresh price now"));
        }
        ethFeed.push(1_790e8, NOW + 1);
        refuses(terms(), waits("no fresh price now"));
        ethFeed.push(1_790e8, NOW);
        ethFeed.setDecimals(6);
        refuses(terms(), waits("no fresh price now"));
        ethFeed.setDecimals(8);
        ethFeed.setBroken(true);
        refuses(terms(), waits("no fresh price now"));
        ethFeed.setBroken(false);
        usdFeed.setBroken(true);
        refuses(terms(), waits("no fresh price now"));
    }

    // Catches: money that goes to somebody else than the owner of the account it leaves.
    function test_only_the_wallet_that_owns_the_account_is_paid() public {
        StopOrder.Terms memory t = terms();
        t.receiver = MALLORY;
        refuses(t, invalid("receiver"));
        t.receiver = address(0);
        refuses(t, invalid("receiver"));
    }

    function test_it_ends_with_its_last_second() public {
        ethFeed.push(1_790e8, END);
        usdFeed.push(1e8, END);
        vm.warp(END);
        ask(terms());
        vm.warp(END + 1);
        refuses(terms(), abi.encodeWithSelector(PollNever.selector, "ran out"));
    }

    function test_terms_that_make_no_sense_are_refused() public {
        StopOrder.Terms memory t = terms();
        t.buyToken = t.sellToken;
        refuses(t, invalid("same token"));
        t = terms();
        t.sellToken = address(other);
        refuses(t, invalid("token not listed"));
        t = terms();
        t.sellAmount = 0;
        refuses(t, invalid("amount"));
        t.sellAmount = uint256(type(uint112).max) + 1;
        refuses(t, invalid("amount"));
        t = terms();
        t.leastAmount = 0;
        refuses(t, invalid("least amount"));
        t.leastAmount = uint256(type(uint112).max) + 1;
        refuses(t, invalid("least amount"));
        t = terms();
        t.trigger = 0;
        refuses(t, invalid("trigger"));
        t.trigger = uint256(type(uint128).max) + 1;
        refuses(t, invalid("trigger"));
    }

    function digest(CowOrder memory o) internal pure returns (bytes32) {
        bytes32 orderType = 0xd5a25ba2e97094ad7d83dc28a6572da797d6b3e7fc6663bd93efb789fc17e489;
        return keccak256(abi.encodePacked(hex"1901", DOMAIN, keccak256(abi.encode(orderType, o))));
    }

    // Catches: any other order that settles in its name.
    function testFuzz_only_that_very_order_settles(uint256 field, uint256 change) public {
        CowOrder memory o = ask(terms());
        address owner = accounts.proxyOf(ALICE);
        bytes memory input = abi.encode(terms());
        stops.verify(owner, address(this), digest(o), DOMAIN, 0, input, "", o);
        change = between(change, 1, type(uint32).max / 2);
        field = field % 6;
        if (field == 0) o.sellAmount += change;
        if (field == 1) o.buyAmount -= change % 1e6 + 1;
        if (field == 2) o.validTo += uint32(change);
        if (field == 3) o.receiver = MALLORY;
        if (field == 4) o.partiallyFillable = true;
        if (field == 5) o.appData = bytes32(change);
        bytes32 changed = digest(o);
        vm.expectRevert(invalid("another order"));
        stops.verify(owner, address(this), changed, DOMAIN, 0, input, "", o);
    }

    /// Whatever the prices are, it sells exactly when the exact quotient is at or below the trigger.
    function testFuzz_the_trigger_is_exact(uint64 eth, uint64 usd, uint128 trigger) public {
        vm.assume(eth > 0 && usd > 0 && trigger > 0 && eth <= uint64(type(int64).max));
        ethFeed.push(int256(uint256(eth)), NOW);
        usdFeed.push(int256(uint256(usd)), NOW);
        StopOrder.Terms memory t = terms();
        t.trigger = trigger;
        if (uint256(eth) * 1e18 <= uint256(trigger) * usd) ask(t);
        else refuses(t, waits("above the trigger"));
    }

    function test_it_needs_the_contract_it_reads_from() public {
        vm.expectRevert();
        new StopOrder(RepeatOrder(address(0)));
    }

    function test_it_says_what_it_is() public view {
        require(stops.supportsInterface(stops.getTradeableOrder.selector) && stops.supportsInterface(0x01ffc9a7), "itself");
        require(!stops.supportsInterface(0xffffffff), "nothing else");
    }
}
