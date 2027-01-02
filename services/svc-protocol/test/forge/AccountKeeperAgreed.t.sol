// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";
import {KeeperKit, KeeperVm, kvm} from "./KeeperKit.sol";

/**
 * What gives more away waits a week, and a day once one friend signed that they agree to exactly that. Two things are held here: that the friend's word is
 * good for one thing, once, and that no kind of request is a way around the week.
 */
contract AccountKeeperAgreedTest is KeeperKit {
    bytes4 private immutable NOT_YOURS = AccountKeeper.NotYours.selector;
    bytes4 private immutable NOT_ALLOWED = AccountKeeper.NotAllowed.selector;
    bytes4 private immutable TOO_SOON = AccountKeeper.TooSoon.selector;
    bytes4 private immutable DISPUTED = AccountKeeper.Disputed.selector;
    bytes32 private constant PAYMENT =
        keccak256("AgreeToPayment(address account,address token,address to,uint256 amount,uint256 asked,bytes32 request,uint256 deadline)");
    bytes32 private constant CHANGE = keccak256("AgreeToChange(address account,bytes change,uint256 asked,bytes32 request,uint256 deadline)");

    function _typed(bytes32 said) private view returns (bytes32) {
        bytes32 kind = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
        bytes32 domain = keccak256(abi.encode(kind, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(keeper)));
        return keccak256(abi.encodePacked("\x19\x01", domain, said));
    }

    // Catches: a large payment that leaves before its week, or one that a friend agreed to and that still waits for it.
    function test_a_week_and_a_day_with_a_friend() public {
        bytes memory house = _payLater(shop, 500_000);
        uint256 start = block.timestamp;
        _yes(owner, house);
        _later(SLOW - 1);
        _no(owner, house, TOO_SOON);
        _later(1);
        _yes(owner, house);
        require(usd.balanceOf(shop) == 500_000, "not after the week");

        start = block.timestamp;
        kvm.recordLogs();
        bytes32 id = _ask(owner, house);
        _later(5 hours);
        kvm.recordLogs();
        _yes(shop, _agrees(1, id, house)); // anybody may hand it in
        KeeperVm.Log[] memory logs = kvm.getRecordedLogs();
        require(logs.length == 1 && logs[0].topics[0] == AccountKeeper.Agreed.selector && logs[0].topics[2] == id, "nobody is told");
        require(address(uint160(uint256(logs[0].topics[3]))) == friends[1], "who agreed");
        require(abi.decode(logs[0].data, (uint256)) == start + DAY && keeper.readyAt(id) == start + DAY, "not counted from the asking");
        kvm.warp(start + DAY - 1);
        _no(owner, house, TOO_SOON);
        _later(1);
        _no(friends[1], house, NOT_YOURS); // who agreed can't do it
        _yes(owner, house);
        require(usd.balanceOf(shop) == 1_000_000, "not after the day");
    }

    // Catches: one friend's word that is used for the same payment again, or for the same one asked for later.
    function test_a_word_works_once() public {
        bytes memory house = _payLater(shop, 300_000);
        bytes32 id = _ask(owner, house);
        bytes memory word = _agrees(0, id, house);
        _yes(shop, word);
        _no(shop, word, NOT_ALLOWED);
        _no(shop, _agrees(1, id, house), NOT_ALLOWED); // a second friend changes nothing
        _later(DAY);
        _yes(owner, house);
        _no(shop, word, NOT_ALLOWED);
        uint256 deadline = block.timestamp + 5 days;
        require(_ask(owner, house) == id, "the same thing has another name");
        bytes memory early = _agreeCall(friendKey[0], keeper.agreeDigest(safe, id, house, deadline), id, house, deadline);
        _no(shop, word, NOT_ALLOWED);
        // Stopped, and asked for again in the same second: it is another request.
        _yes(owner, _stopCall());
        _no(shop, early, NOT_ALLOWED);
        bytes32 again = _ask(owner, house);
        require(again != id, "the same name after a stop");
        _no(shop, _agreeCall(friendKey[0], _signedFor(early), again, house, deadline), NOT_ALLOWED);
        _later(SLOW - 1);
        _no(owner, house, TOO_SOON);
        require(usd.balanceOf(shop) == 300_000, "paid twice for one word");
    }

    /// Any digest from before will do: it is not the one of now.
    function _signedFor(bytes memory before) private pure returns (bytes32) {
        return keccak256(before);
    }

    // Catches: a word that was given before anything was asked for. Whoever holds the key could collect those, and use them on the day they like.
    function test_nobody_agrees_before_it_was_asked_for() public {
        bytes memory house = _payLater(shop, 500_000);
        uint256 deadline = block.timestamp + 5 days;
        bytes32 id = keccak256(abi.encode(safe, keeper.accountOf(safe).round, bytes32(0), house));
        bytes32 guess = _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_000, uint256(0), id, deadline)));
        _no(shop, _agreeCall(friendKey[0], guess, id, house, deadline), NOT_ALLOWED);
        try keeper.agreeDigest(safe, id, house, deadline) {
            revert("something to sign for nothing");
        } catch {}
        _later(1 hours);
        require(_ask(owner, house) == id, "another name");
        _no(shop, _agreeCall(friendKey[0], guess, id, house, deadline), NOT_ALLOWED);
    }

    // Catches: a word for one payment that lets another one go: another amount, payee, coin, account or contract, another friend's, or a later time.
    function test_a_word_is_good_for_exactly_one_payment() public {
        bytes memory house = _payLater(shop, 500_000);
        bytes32 id = _ask(owner, house);
        uint256 asked = block.timestamp;
        uint256 until = block.timestamp + 5 days;
        bytes32 good = _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_000, asked, id, until)));
        require(keeper.agreeDigest(safe, id, house, until) == good, "a friend's wallet shows something else");
        bytes32[9] memory wrong = [
            _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_001, asked, id, until))),
            _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), thief, 500_000, asked, id, until))),
            _typed(keccak256(abi.encode(PAYMENT, safe, address(0), shop, 500_000, asked, id, until))),
            _typed(keccak256(abi.encode(PAYMENT, thief, address(usd), shop, 500_000, asked, id, until))),
            _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_000, asked - 1, id, until))),
            _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_000, asked, bytes32(0), until))),
            _typed(keccak256(abi.encode(PAYMENT, safe, address(usd), shop, 500_000, asked, id, until + 1))),
            _typed(keccak256(abi.encode(CHANGE, safe, keccak256(house), asked, id, until))),
            keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", good))
        ];
        for (uint256 i; i < wrong.length; ++i) _no(shop, _agreeCall(friendKey[0], wrong[i], id, house, until), NOT_ALLOWED);
        _onlyItsOwnCall(good, id, house, until);
        // Somebody else's signature under a friend's name, a time that is over, and one further ahead than anybody may sign.
        _no(shop, abi.encodeCall(AccountKeeper.agree, (safe, id, house, friends[0], until, _signed(thiefKey, good))), NOT_ALLOWED);
        _no(shop, abi.encodeCall(AccountKeeper.agree, (safe, id, house, friends[0], until, _signed(friendKey[1], good))), NOT_ALLOWED);
        _noUntil(id, house, block.timestamp + 7 days + 1);
        _noUntil(id, house, block.timestamp);
        // Control
        _yes(shop, _agreeCall(friendKey[0], good, id, house, until));
        _later(DAY);
        _no(owner, _payLater(thief, 900_000), TOO_SOON);
        _yes(owner, house);
        require(usd.balanceOf(shop) == 500_000 && usd.balanceOf(thief) == 0, "another payment went");
    }

    /// The call that is handed in has to be the one that waits under this name, in this account.
    function _onlyItsOwnCall(bytes32 good, bytes32 id, bytes memory house, uint256 until) private {
        bytes memory more = _payLater(thief, 900_000);
        bytes32 other = _ask(owner, more);
        _no(shop, _agreeCall(friendKey[0], good, other, house, until), NOT_ALLOWED);
        _no(shop, _agreeCall(friendKey[0], good, id, more, until), NOT_ALLOWED);
        _no(shop, _agreeCall(friendKey[0], good, other, more, until), NOT_ALLOWED);
        address mine = safe;
        safe = _make(keeper, owner);
        _no(shop, _agreeCall(friendKey[0], good, id, house, until), NOT_ALLOWED);
        safe = mine;
    }

    function _noUntil(bytes32 id, bytes memory call, uint256 deadline) private {
        _no(shop, _agreeCall(friendKey[0], keeper.agreeDigest(safe, id, call, deadline), id, call, deadline), NOT_ALLOWED);
    }

    // Catches: a friend who calls it with their own wallet and is asked for a signature as well, or somebody else who says it in a friend's name; and a
    // call that was sent for one request and arrives when another one waits.
    function test_a_friend_may_say_it_themselves() public {
        bytes memory house = _payLater(shop, 500_000);
        bytes32 id = _ask(owner, house);
        uint256 until = block.timestamp + 1 hours;
        bytes memory word = abi.encodeCall(AccountKeeper.agree, (safe, id, house, friends[0], until, ""));
        address[5] memory others = [owner, daily, heir, thief, friends[1]];
        for (uint256 i; i < 5; ++i) _no(others[i], word, NOT_ALLOWED);
        _no(friends[0], abi.encodeCall(AccountKeeper.agree, (safe, id, _payLater(thief, 1), friends[0], until, "")), NOT_ALLOWED);
        _later(1 hours);
        _no(friends[0], word, NOT_ALLOWED);
        kvm.warp(until - 1);
        _yes(friends[0], word);
        _later(DAY - 1 hours + 1);
        _yes(owner, house);
        require(usd.balanceOf(shop) == 500_000, "not paid");
        // Nobody else who calls it for themselves.
        id = _ask(owner, house);
        for (uint256 i; i < 4; ++i) {
            _no(others[i], abi.encodeCall(AccountKeeper.agree, (safe, id, house, others[i], block.timestamp + 1, "")), NOT_YOURS);
        }
    }

    // Catches: somebody who gains by it, or nobody at all, agreeing: the owner's own key, the everyday one, the heir, a stranger, a friend of before.
    function test_who_may_agree() public {
        bytes memory house = _payLater(shop, 100_000);
        bytes32 id = _ask(owner, house);
        uint256 deadline = block.timestamp + DAY;
        bytes32 digest = keeper.agreeDigest(safe, id, house, deadline);
        uint256[4] memory keys = [ownerKey, thiefKey, _key(), _key()];
        // The everyday key and the heir, with keys that this test knows.
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, kvm.addr(keys[2]))));
        _slowly(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, kvm.addr(keys[3]), SILENCE)));
        kvm.warp(deadline - 1);
        for (uint256 i; i < 4; ++i) _no(shop, _agreeCall(keys[i], digest, id, house, deadline), NOT_YOURS);

        // A friend who is the heir as well: as a friend they help to bring somebody back, and to this they don't agree.
        bytes memory heirToo = abi.encodeCall(AccountKeeper.setHeir, (safe, friends[0], SILENCE));
        _slowly(owner, heirToo);
        _yes(owner, _stopCall());
        id = _ask(owner, house);
        _no(shop, _agrees(0, id, house), NOT_YOURS);
        _yes(shop, _agrees(1, id, house));

        // Whoever isn't a friend any more, and an account without any.
        bytes memory none = abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0));
        _slowly(owner, none);
        _yes(owner, _stopCall());
        id = _ask(owner, house);
        for (uint256 i; i < 3; ++i) _no(shop, _agrees(i, id, house), NOT_YOURS);
        _later(SLOW - 1);
        _no(owner, house, TOO_SOON);
        _later(1);
        _yes(owner, house);
    }

    // Catches: a kind of request that gives more away and comes sooner than a payment, with or without a friend, and so makes the week worth nothing.
    function test_nothing_is_a_way_around_the_week() public {
        bytes[] memory all = _everythingSlow();
        for (uint256 i; i < all.length; ++i) {
            for (uint256 with; with < 2; ++with) {
                safe = _make(keeper, owner);
                usd.mint(safe, 1_000_000);
                bytes memory call = _everythingSlow()[i];
                bytes32 id = _ask(owner, call);
                bytes32 before = _all();
                if (with == 1) _yes(shop, _agrees(i % 3, id, call));
                _later((with == 1 ? DAY : SLOW) - 1);
                _no(owner, call, TOO_SOON);
                require(_all() == before, "it counted already");
                _later(1);
                _yes(owner, call);
                require(_all() != before, "it does nothing, so this shows nothing");
            }
        }
    }

    /// What of an account anybody can gain by.
    function _all() private view returns (bytes32) {
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        (uint128 cap, bool own) = keeper.capOf(safe, address(usd), thief);
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        return keccak256(abi.encode(perDay, perPayee, cap, own, a.owner, a.heir, a.guardians, a.next, usd.balanceOf(safe)));
    }

    function _everythingSlow() private view returns (bytes[] memory all) {
        all = new bytes[](7);
        all[0] = _payLater(thief, 1_000_000);
        all[1] = abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(1_000_000, 1_000_000)));
        all[2] = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 1_000_000));
        all[3] = abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0));
        all[4] = abi.encodeCall(AccountKeeper.setHeir, (safe, thief, 90 days));
        all[5] = abi.encodeCall(AccountKeeper.setOwner, (safe, thief));
        all[6] = abi.encodeCall(AccountKeeper.leave, (safe, thief));
    }

    // Catches: what counts at once taking more than the limits all keys share, whoever is given something by it.
    function test_what_counts_at_once_takes_no_more_than_the_limit() public {
        AccountKeeper.Terms memory t;
        (t.token, t.perDay, t.total, t.until) = (address(usd), 1_000_000, 1_000_000, uint48(block.timestamp + 300 days));
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, thief)));
        _yes(owner, abi.encodeCall(AccountKeeper.allow, (safe, shop, t)));
        _yes(owner, abi.encodeCall(AccountKeeper.setDailyWith, (safe, fresh, t)));
        address[3] memory who = [shop, fresh, owner];
        for (uint256 i; i < 3; ++i) {
            for (uint160 j; j < 5; ++j) _as(who[i], _payCall(address(0x9000 + j), 400));
            _as(who[i], _payCall(address(0x9009), 200));
        }
        require(usd.balanceOf(safe) == 1_000_000 - 1_000, "a way past the limit");
    }

    // Catches: a raise that was voided by lowering the limit, and that a friend's word brings back.
    function test_a_friend_brings_nothing_back_that_is_void() public {
        bytes memory raise = abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(900_000, 900_000)));
        bytes32 id = _ask(owner, raise);
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(10, 10))));
        _as(shop, _agrees(0, id, raise));
        _later(DAY);
        _yes(owner, raise); // only asks
        (uint128 perDay, ) = keeper.limitOf(safe, address(usd));
        require(perDay == 10, "it came back");

        // A claim and a stop end whatever a friend agreed to.
        bytes memory theft = _payLater(thief, 900_000);
        id = _ask(owner, theft);
        uint256 deadline = block.timestamp + 5 days;
        bytes memory late = _agreeCall(friendKey[2], keeper.agreeDigest(safe, id, theft, deadline), id, theft, deadline);
        _yes(shop, _agrees(0, id, theft));
        _yes(shop, _recover(fresh));
        _later(DAY);
        _no(owner, theft, DISPUTED);
        _no(shop, late, NOT_ALLOWED);
        _yes(owner, _stopCall());
        _later(7 days);
        _yes(owner, theft); // only asks
        _no(owner, theft, TOO_SOON);
        require(usd.balanceOf(thief) == 0, "it went");
    }

    // Catches: a friend who agrees on the third day, and it waits longer for that, or is over before anybody can do it.
    function test_a_late_word_counts_at_once_and_makes_nothing_later() public {
        bytes memory house = _payLater(shop, 500_000);
        bytes32 id = _ask(owner, house);
        uint256 start = block.timestamp;
        _later(3 days);
        _no(owner, house, TOO_SOON);
        _yes(shop, _agrees(0, id, house));
        require(keeper.readyAt(id) == block.timestamp, "not at once");
        _later(14 days - 1);
        _yes(owner, house);
        require(usd.balanceOf(shop) == 500_000, "it was over too early");
        // From the week on there is nothing to agree to.
        id = _ask(owner, house);
        start = block.timestamp;
        _later(SLOW - 1);
        bytes memory word = _agrees(0, id, house);
        _later(1);
        _no(shop, word, NOT_ALLOWED);
        require(keeper.readyAt(id) == start + SLOW, "moved");
    }

    // Catches: a friend who can start something, without the key, by agreeing to it.
    function test_a_friend_alone_gets_nothing() public {
        bytes memory theft = _payLater(friends[0], 900_000);
        _no(friends[0], theft, NOT_YOURS);
        _yes(owner, _payLater(shop, 10));
        bytes32 id = _ask(owner, _payLater(shop, 11));
        uint256 deadline = block.timestamp + DAY;
        _no(friends[0], _agreeCall(friendKey[0], keccak256("x"), id, theft, deadline), NOT_ALLOWED);
        _yes(friends[0], _agrees(0, id, _payLater(shop, 11)));
        _later(30 days);
        _no(friends[0], _payLater(shop, 11), NOT_YOURS);
        // It is no sign that the owner is there either.
        require(keeper.accountOf(safe).lastSeen == T0, "a friend kept the heir out");
    }

    // Catches: a second device that signs as a contract not counting, or a friend's wallet that answers yes to anybody else's words.
    function test_a_friend_can_be_a_contract() public {
        address wallet = address(new YesWallet(friends[2]));
        address[] memory set = new address[](3);
        (set[0], set[1], set[2]) = (friends[0], friends[1], wallet);
        for (uint256 i = 2; i > 0 && set[i] < set[i - 1]; --i) (set[i], set[i - 1]) = (set[i - 1], set[i]);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, set, 2, 0)));
        bytes memory house = _payLater(shop, 500_000);
        bytes32 id = _ask(owner, house);
        uint256 deadline = block.timestamp + DAY;
        bytes32 digest = keeper.agreeDigest(safe, id, house, deadline);
        _no(shop, abi.encodeCall(AccountKeeper.agree, (safe, id, house, wallet, deadline, _signed(friendKey[1], digest))), NOT_ALLOWED);
        _yes(shop, abi.encodeCall(AccountKeeper.agree, (safe, id, house, wallet, deadline, _signed(friendKey[2], digest))));
    }

    // ── Bad friends, now that a change may wait longer than their claim ──────

    // Catches: two bad friends who see that they are being replaced, and take the account in the week that takes: their claim is faster than the change.
    function test_bad_friends_claim_while_they_are_being_replaced() public {
        require(keeper.recoveryWait() < keeper.slowWait(), "this is about another contract");
        address[] memory others = new address[](3);
        (others[0], others[1], others[2]) = (address(0x7001), address(0x7002), address(0x7003));
        bytes memory change = abi.encodeCall(AccountKeeper.setGuardians, (safe, others, 2, 3));
        _yes(owner, change);
        _later(SLOW - 1);
        _yes(thief, _recover(thief)); // a second before it counts, and it is void
        _later(3 days - 1);
        _no(thief, _takeCall(), TOO_SOON);
        // The owner looks a last time, and has all of the peace for the change.
        _yes(owner, _stopCall());
        _later(7 days);
        _yes(owner, change);
        for (uint256 day; day < 7; ++day) {
            _no(thief, _recover(thief), TOO_SOON);
            _later(DAY);
        }
        _yes(owner, change);
        _no(thief, _recover(thief), NOT_ALLOWED);
        _later(400 days);
        _no(thief, _recover(thief), NOT_ALLOWED);
        require(_ownerNow() == owner && usd.balanceOf(safe) == 1_000_000, "they got something");
    }

    // Catches: the same, and the one good friend can't help. With them it takes the time to appeal and a day.
    function test_the_good_friend_helps_to_replace_the_bad_ones() public {
        bytes memory change = abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0));
        _yes(thief, _recover(thief));
        _yes(owner, _stopCall());
        _later(7 days);
        bytes32 id = _ask(owner, change);
        _yes(shop, _agrees(2, id, change));
        _later(DAY);
        _yes(owner, change);
        require(keeper.accountOf(safe).guardians.length == 0, "they are still there");
    }

    // ── How much is gone ────────────────────────────────────────────────────

    /// Everything a thief can do who knows all of this: takes what goes today as soon as it goes, asks for everything in every way, and does it the second it can.
    function _goneAfter(uint256 time, bool withOwner, bool withDaily, bool withFriend) private returns (uint256) {
        safe = _make(keeper, owner);
        usd.mint(safe, 1_000_000);
        uint256 end = block.timestamp + time;
        bytes[] memory all = _everythingSlow();
        if (withOwner) {
            for (uint256 i; i < all.length; ++i) {
                bytes32 id = _ask(owner, all[i]);
                if (withFriend) _yes(shop, _agrees(0, id, all[i]));
            }
        }
        while (true) {
            for (uint160 i; i < 3; ++i) {
                address to = address(0xA000 + i);
                uint256 left = keeper.leftToday(safe, address(usd), to);
                if (left == 0) continue;
                if (withDaily) _as(daily, _payCall(to, left));
                else if (withOwner) _as(owner, _payCall(to, left));
            }
            if (withOwner && block.timestamp >= end - time + DAY) {
                uint256 rest = usd.balanceOf(safe);
                // What is asked for is one amount, and the day's limit went out of it meanwhile. Leaving takes all there is.
                if (rest != 0 && keeper.accountOf(safe).owner == owner && _as(owner, all[6]) && keeper.accountOf(safe).owner == address(0)) return 1_000_000;
            }
            if (block.timestamp + 1 hours > end) break;
            _later(1 hours);
        }
        return 1_000_000 - usd.balanceOf(safe);
    }

    // What can be gone when nobody looks. 1,000,000 in it, 1,000 a day. Catches: any cell that isn't true, so also one that is better than it says.
    function test_how_much_is_gone_when_nobody_looks() public {
        uint256[4] memory times = [uint256(30 hours), 3 days, 6 days, 8 days];
        uint256[4][4] memory gone = [
            [uint256(2_000), 3_000, 6_000, 8_000], // the everyday key alone
            [uint256(2_000), 3_000, 6_000, 1_000_000], // the main key
            [uint256(2_000), 3_000, 6_000, 1_000_000], // both
            [uint256(1_000_000), 1_000_000, 1_000_000, 1_000_000] // the main key, and a friend who agrees
        ];
        for (uint256 i; i < 4; ++i) {
            for (uint256 j; j < 4; ++j) {
                uint256 is_ = _goneAfter(times[j], i != 0, i == 0 || i == 2, i == 3);
                _say(i * 10 + j, is_);
                require(is_ == gone[i][j], "another amount is gone");
            }
        }
    }

    function _say(uint256 cell, uint256 gone) private view {
        (bool ok, ) = address(0x000000000000000000636F6e736F6c652e6c6f67).staticcall(abi.encodeWithSignature("log(uint256,uint256)", cell, gone));
        require(ok, "nobody to say it to");
    }
}

/// A wallet that is a contract, and signs with one key.
contract YesWallet {
    address private immutable _by;

    constructor(address by) {
        _by = by;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) return 0;
        return ecrecover(hash, uint8(signature[64]), bytes32(signature[:32]), bytes32(signature[32:64])) == _by ? this.isValidSignature.selector : bytes4(0);
    }
}
