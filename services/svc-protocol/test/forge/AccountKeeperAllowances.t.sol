// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {KeeperKit, kvm} from "./KeeperKit.sol";

/// What a person, an app or a card may take, and the one call that ends all of it.
contract AccountKeeperAllowancesTest is KeeperKit {
    address private app = address(0xA99);
    address private card = address(0xCA4D);
    bytes4 private immutable NOT_YOURS = AccountKeeper.NotYours.selector;
    bytes4 private immutable OVER = AccountKeeper.OverLimit.selector;
    bytes4 private immutable NOT_ALLOWED = AccountKeeper.NotAllowed.selector;

    function _terms(uint128 perDay, uint128 total, uint256 lasts) private view returns (AccountKeeper.Terms memory t) {
        (t.token, t.perDay, t.total, t.until) = (address(usd), perDay, total, uint48(block.timestamp + lasts));
    }

    function _only(AccountKeeper.Terms memory t, address payee) private pure returns (AccountKeeper.Terms memory) {
        t.payees = new address[](1);
        t.payees[0] = payee;
        return t;
    }

    function _allowCall(address who, AccountKeeper.Terms memory t) private view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.allow, (safe, who, t));
    }

    function _stopAll() private view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.stopAll, (safe));
    }

    function _pieces(address who, address to) private view returns (uint256) {
        return keeper.leftFor(safe, who, address(usd), to);
    }

    // Catches: an allowance that pays more than its day, its total, past its end, somebody else or another token.
    function test_an_allowance_holds_on_every_side() public {
        _no(app, _payCall(shop, 1), NOT_YOURS);
        _yes(owner, _allowCall(app, _only(_terms(100, 250, 30 days), shop)));
        require(_pieces(app, shop) == 100 && _pieces(app, thief) == 0, "it says something else");
        _no(app, _payCall(thief, 1), OVER);
        _no(app, abi.encodeCall(AccountKeeper.pay, (safe, address(0), shop, 1)), NOT_YOURS);
        _yes(app, _payCall(shop, 100));
        _no(app, _payCall(shop, 1), OVER);
        _later(DAY - 1);
        _no(app, _payCall(shop, 1), OVER);
        _later(3 hours + 1);
        _yes(app, _payCall(shop, 100));
        _later(2 days);
        // 50 are left of the total.
        _no(app, _payCall(shop, 51), OVER);
        _yes(app, _payCall(shop, 50));
        _later(2 days);
        _no(app, _payCall(shop, 1), OVER);
        require(usd.balanceOf(shop) == 250, "not to the cent");

        _yes(owner, _allowCall(app, _terms(100, 250, 30 days)));
        _later(30 days - 1);
        _yes(app, _payCall(shop, 1));
        _later(1);
        _no(app, _payCall(shop, 1), OVER);
    }

    // Catches: an allowance that can ask, set, stop or give something itself.
    function test_an_allowance_only_pays() public {
        _yes(owner, _allowCall(app, _terms(100, 250, 30 days)));
        _no(app, _payLater(shop, 1), NOT_YOURS);
        _no(app, _stopAll(), NOT_YOURS);
        _no(app, _stopCall(), NOT_YOURS);
        _no(app, _allowCall(app, _terms(400, 400, 1 days)), NOT_YOURS);
        _no(daily, _allowCall(daily, _terms(400, 400, 1 days)), NOT_YOURS);
        _no(app, abi.encodeCall(AccountKeeper.setDaily, (safe, app)), NOT_YOURS);
        _no(app, abi.encodeCall(AccountKeeper.setDailyWith, (safe, app, _terms(1, 1, 1 days))), NOT_YOURS);
    }

    // Catches: twenty allowances that take more in a day than the account gives.
    function test_all_together_stay_under_the_limit_of_the_account() public {
        for (uint160 i; i < 20; ++i) _yes(owner, _allowCall(address(0x9000 + i), _terms(400, 4_000, 30 days)));
        _no(owner, _allowCall(app, _terms(400, 4_000, 30 days)), NOT_ALLOWED);
        uint256 paid;
        for (uint160 i; i < 20; ++i) {
            // Each to another address, so that only the day of the account holds them.
            if (_as(address(0x9000 + i), _payCall(address(0x8000 + i), 300))) paid += 300;
        }
        require(paid == 900 && usd.balanceOf(safe) == 999_100, "more than the day");
        _no(daily, _payCall(shop, 101), OVER);
        _yes(owner, _payCall(shop, 100));
        require(_pieces(address(0x9000), shop) == 0, "it says there is something left");
    }

    // Catches: a second allowance, or one given anew, that forgets what was taken today.
    function test_given_anew_the_day_still_counts() public {
        _yes(owner, _allowCall(app, _terms(100, 100, 30 days)));
        _yes(app, _payCall(shop, 100));
        _yes(owner, _allowCall(app, _terms(150, 500, 30 days)));
        require(keeper.allowancesOf(safe).length == 1, "twice");
        _no(app, _payCall(shop, 51), OVER);
        _yes(app, _payCall(shop, 50));
        _yes(owner, _allowCall(app, _terms(0, 0, 0)));
        _no(app, _payCall(shop, 1), NOT_YOURS);
        _yes(owner, _allowCall(app, _terms(150, 500, 30 days)));
        _no(app, _payCall(shop, 1), OVER);
    }

    // Catches: ending one that takes another one with it, or leaves it.
    function test_ending_one_leaves_the_others() public {
        for (uint160 i; i < 3; ++i) _yes(owner, _allowCall(address(0x9000 + i), _terms(100 + uint128(i), 400, 30 days)));
        _yes(owner, _allowCall(address(0x9000), _terms(0, 0, 0)));
        _no(owner, _allowCall(address(0x9000), _terms(0, 0, 0)), NOT_ALLOWED);
        _no(address(0x9000), _payCall(shop, 1), NOT_YOURS);
        require(_pieces(address(0x9001), shop) == 101 && _pieces(address(0x9002), shop) == 102, "another one");
        require(keeper.allowancesOf(safe).length == 2, "not two");
    }

    // Catches: one without an end, a total, somebody who takes it, or with the owner or the Safe as the one who does.
    function test_what_is_no_allowance() public {
        _no(owner, _allowCall(app, _terms(100, 100, 0)), NOT_ALLOWED);
        _no(owner, _allowCall(app, _terms(100, 100, 367 days)), NOT_ALLOWED);
        _no(owner, _allowCall(app, _terms(100, 0, 1 days)), NOT_ALLOWED);
        _no(owner, _allowCall(address(0), _terms(100, 100, 1 days)), NOT_ALLOWED);
        _no(owner, _allowCall(owner, _terms(100, 100, 1 days)), NOT_ALLOWED);
        _no(owner, _allowCall(safe, _terms(100, 100, 1 days)), NOT_ALLOWED);
        AccountKeeper.Terms memory many = _terms(100, 100, 1 days);
        many.payees = new address[](21);
        _no(owner, _allowCall(app, many), NOT_ALLOWED);
    }

    // Catches: a stolen or forgotten daily key that goes on for ever, and an old one that keeps paying after another took its place.
    function test_the_daily_key_has_terms_too() public {
        _yes(owner, abi.encodeCall(AccountKeeper.setDailyWith, (safe, daily, _terms(300, 900, 30 days))));
        uint256 taken;
        for (uint256 i; i < 40; ++i) {
            if (_as(daily, _payCall(address(uint160(0x8000 + i)), 300))) taken += 300;
            _later(DAY + 3 hours);
        }
        require(taken == 900, "a stolen one took more than its total");
        // It has terms for dollars, so it has none for anything else.
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0), AccountKeeper.Limit(1 ether, 1 ether))));
        _later(SLOW);
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0), AccountKeeper.Limit(1 ether, 1 ether))));
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(0), shop, 1)), NOT_YOURS);
        _no(owner, _allowCall(daily, _terms(0, 0, 0)), NOT_ALLOWED);

        _yes(owner, abi.encodeCall(AccountKeeper.setDailyWith, (safe, daily, _terms(300, 900, 30 days))));
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, card)));
        _no(daily, _payCall(shop, 1), NOT_YOURS);
        _yes(card, _payCall(shop, 400));
    }

    // Catches: a new account whose daily key has no terms, and somebody who makes one with terms for nobody.
    function test_made_with_terms() public {
        AccountKeeper.Terms memory t = _terms(200, 600, 30 days);
        kvm.prank(owner);
        safe = keeper.makeWith(_start(), 77, t);
        usd.mint(safe, 1_000);
        require(keeper.accountOf(safe).owner == owner && keeper.accountOf(safe).daily == daily, "whose");
        _no(daily, _payCall(shop, 201), OVER);
        _yes(daily, _payCall(shop, 200));
        AccountKeeper.Start memory s = _start();
        s.daily = address(0);
        _no(owner, abi.encodeCall(AccountKeeper.makeWith, (s, 78, t)), NOT_ALLOWED);
    }

    // Catches: anything of this person's that goes on paying after one call, and that anybody but the owner opens again.
    function test_one_call_stops_everything() public {
        _yes(owner, _allowCall(app, _terms(100, 1_000, 30 days)));
        _yes(owner, _allowCall(card, _only(_terms(100, 1_000, 30 days), shop)));
        _yes(owner, _payLater(shop, 9_000));
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(5_000, 5_000))));
        _yes(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
        _later(SLOW);
        _yes(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
        _yes(owner, _stopAll());
        uint256 before = usd.balanceOf(safe);
        _no(app, _payCall(shop, 1), NOT_YOURS);
        _no(card, _payCall(shop, 1), NOT_YOURS);
        _no(daily, _payCall(shop, 1), NOT_YOURS);
        _no(fresh, _acceptCall(), NOT_YOURS);
        // Asked anew, it waits anew.
        _yes(owner, _payLater(shop, 9_000));
        _no(owner, _payLater(shop, 9_000), AccountKeeper.TooSoon.selector);
        require(usd.balanceOf(safe) == before && keeper.allowancesOf(safe).length == 0, "something left");
        (uint128 perDay, ) = keeper.limitOf(safe, address(usd));
        require(perDay == 1_000, "the limits went too");
        // Named again, nobody has the old terms back.
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, daily)));
        _yes(daily, _payCall(shop, 1));
        _no(app, _payCall(shop, 1), NOT_YOURS);
    }

    // Catches: a subscription that somebody forgot, and the heir waits until it runs out, or for good if it is renewed by itself.
    function test_an_allowance_never_keeps_the_heir_out() public {
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        _yes(owner, _allowCall(app, _terms(10, 1_000, 366 days)));
        for (uint256 month; month < 6; ++month) {
            _later(30 days);
            _yes(app, _payCall(shop, 10));
        }
        _no(app, abi.encodeCall(AccountKeeper.alive, (safe)), NOT_YOURS);
        _yes(heir, inherit);
        _later(29 days);
        _yes(app, _payCall(shop, 10));
        _later(1 days);
        _yes(heir, _takeCall());
    }

    // Catches: somebody who only has the daily phone with them and can't stop anything, and a thief with it who stops again and again.
    function test_the_daily_key_stops_everything_once() public {
        _yes(owner, _allowCall(app, _terms(100, 1_000, 30 days)));
        _yes(owner, _payLater(shop, 9_000));
        _later(SLOW);
        _yes(daily, _stopAll());
        _no(daily, _stopAll(), NOT_YOURS);
        _no(daily, _payCall(shop, 1), NOT_YOURS);
        _no(app, _payCall(shop, 1), NOT_YOURS);
        _yes(owner, _payLater(shop, 9_000));
        _no(thief, _stopAll(), NOT_YOURS);
    }

    // Catches: a stop that is held up while friends claim the account, one that ends their claim with the wrong key, and one that one key shouldn't end.
    function test_a_stop_during_a_claim() public {
        _yes(owner, _allowCall(app, _terms(100, 1_000, 30 days)));
        uint256 deadline = block.timestamp + 1 days;
        _yes(shop, _friendsSay(0, 1, fresh, deadline, keeper.recoverDigest(safe, fresh, false, deadline)));
        _yes(daily, _stopAll());
        require(keeper.accountOf(safe).next == fresh && keeper.disputed(safe), "the daily key ended the friends' claim");
        _yes(owner, _stopAll());
        require(keeper.accountOf(safe).next == address(0), "the owner couldn't stop it");
        // As with `stop`, the time to appeal begins.
        require(keeper.accountOf(safe).frozenUntil == block.timestamp + 7 days, "no time to appeal");

        _yes(shop, _recoverAll(fresh));
        _yes(owner, _stopAll());
        require(keeper.accountOf(safe).next == fresh && keeper.disputed(safe), "one key stopped all friends");
        _later(14 days);
        _yes(fresh, _takeCall());
        require(keeper.accountOf(safe).owner == fresh, "the friends' claim got lost");
    }

    // Catches: what a former owner gave, that goes on under the next one, and that comes back with them.
    function test_a_new_owner_begins_with_none() public {
        _yes(owner, _allowCall(app, _terms(100, 1_000, 30 days)));
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
        _yes(fresh, _acceptCall());
        _no(app, _payCall(shop, 1), NOT_YOURS);
        _slowly(fresh, abi.encodeCall(AccountKeeper.setOwner, (safe, owner)));
        _yes(owner, _acceptCall());
        _no(app, _payCall(shop, 1), NOT_YOURS);
        require(keeper.allowancesOf(safe).length == 0, "it came back");
    }

    // Catches: an allowance that pays, or is given, while it is disputed whose account it is.
    function test_nothing_while_it_is_disputed() public {
        _yes(owner, _allowCall(app, _terms(100, 1_000, 30 days)));
        uint256 deadline = block.timestamp + 1 days;
        _yes(shop, _friendsSay(0, 1, fresh, deadline, keeper.recoverDigest(safe, fresh, false, deadline)));
        _no(app, _payCall(shop, 1), AccountKeeper.Disputed.selector);
        _no(owner, _allowCall(card, _terms(100, 1_000, 30 days)), AccountKeeper.Disputed.selector);
        require(_pieces(app, shop) == 0, "it says something is left");
    }

    // Catches: an answer of `leftFor` that `pay` doesn't keep, for any terms and any amounts.
    function testFuzz_what_it_says_is_left_is_what_goes(uint128 perDay, uint128 total, uint32 lasts, uint256[6] calldata amounts, uint32[6] calldata waits) public {
        perDay = 1 + (perDay % 900);
        total = 1 + (total % 3_000);
        _yes(owner, _allowCall(app, _terms(perDay, total, 1 + (lasts % 10 days))));
        uint256 sum;
        for (uint256 i; i < 6; ++i) {
            _later(waits[i] % 2 days);
            uint256 left = _pieces(app, shop);
            uint256 amount = 1 + (amounts[i] % 1_000);
            require(_as(app, _payCall(shop, amount)) == (amount <= left), "it said something else");
            if (amount <= left) sum += amount;
        }
        require(sum <= total && usd.balanceOf(shop) == sum && usd.balanceOf(safe) == 1_000_000 - sum, "not exact");
    }

    // Catches: this contract on a network where coins are worth something.
    function test_no_real_network() public {
        (address factory, address singleton, address handler) = (address(keeper.factory()), keeper.singleton(), keeper.fallbackHandler());
        uint256[6] memory real = [uint256(1), 8453, 42161, 10, 137, 56];
        for (uint256 i; i < 6; ++i) {
            kvm.chainId(real[i]);
            bool made = true;
            try new AccountKeeper(factory, singleton, handler, _waits()) returns (AccountKeeper) {} catch (bytes memory why) {
                made = bytes4(why) != AccountKeeper.OnlyTestNetworks.selector;
            }
            require(!made, "made on a real network");
        }
        kvm.chainId(84532);
        new AccountKeeper(factory, singleton, handler, _waits());
    }
}
