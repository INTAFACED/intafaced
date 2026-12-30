// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {KeeperKit, kvm} from "./KeeperKit.sol";

/**
 * Who has the account in the end when the owner's key and the guardians disagree, row by row. The side that wants what isn't theirs moves at random and
 * as often as it likes. The other side only does what an ordinary person can: look now and then, and press once.
 *
 *   key       guardians              awake                                   ends with          at the latest after
 *   lost      two sign               nobody                                  the person         the recovery's wait
 *   stolen    two, later all sign    friends once a day, once a week later   the person         the time they take, and the long wait
 *   stolen    two sign, never all    thief                                   the thief          the time to appeal, and the slow wait
 *   stolen    key has the last word  thief                                   the thief          the slow wait
 *   stolen    nobody signs           -                                       the thief          the slow wait
 *   held      two are bad            owner once in three days                the owner          the time to appeal
 *   held      two are bad            owner sleeps                            the bad ones       the recovery's wait
 *   held      all are bad or fooled  owner, and one turns                    the owner          the time until they turn
 *   held      all are bad            owner                                   the bad ones       the long wait
 *   held      all are bad, key has   owner once in three days                the owner          at once
 *             the last word
 */
contract AccountKeeperDisputeTest is KeeperKit {
    bytes4 private immutable NOT_YOURS = AccountKeeper.NotYours.selector;
    bytes4 private immutable NOT_ALLOWED = AccountKeeper.NotAllowed.selector;
    bytes4 private immutable TOO_SOON = AccountKeeper.TooSoon.selector;
    bytes4 private immutable DISPUTED = AccountKeeper.Disputed.selector;

    uint256 private _seed;
    address private _thief2 = kvm.addr(_key());

    /// A number below `below`, another one each time.
    function _dice(uint256 below) private returns (uint256) {
        _seed = uint256(keccak256(abi.encode(_seed)));
        return _seed % below;
    }

    function _stolen() private view returns (uint256) {
        return usd.balanceOf(thief) + usd.balanceOf(_thief2);
    }

    function _claimed() private view returns (bool) {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        return a.byGuardians && block.timestamp < a.frozenUntil;
    }

    /// Anything the owner's key and the daily key can do, asked for and done, in the hands of a thief.
    function _thiefActs() private {
        address by = _dice(3) == 0 ? daily : owner;
        uint256 what = _dice(13);
        address to = _dice(2) == 0 ? thief : _thief2;
        if (what < 3) _as(by, _payCall(to, _dice(401)));
        else if (what == 3) _as(by, _payLater(thief, 500_000));
        else if (what == 4) _as(by, _stopCall());
        else if (what == 5) _as(by, abi.encodeCall(AccountKeeper.leave, (safe, thief)));
        else if (what == 6) _as(by, abi.encodeCall(AccountKeeper.setOwner, (safe, _thief2)));
        else if (what == 7) _as(by, abi.encodeCall(AccountKeeper.setDaily, (safe, _dice(2) == 0 ? fresh : daily)));
        else if (what == 8) _as(by, abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0)));
        else if (what == 9) _as(by, abi.encodeCall(AccountKeeper.setHeir, (safe, thief, SILENCE)));
        else if (what == 10) _as(by, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(900_000, 900_000))));
        else if (what == 11) _as(_thief2, _acceptCall());
        else _as(_dice(2) == 0 ? _thief2 : thief, _takeCall());
    }

    function _thiefUntil(uint256 at) private {
        while (block.timestamp < at) {
            _thiefActs();
            uint256 gap = _dice(_dice(3) == 0 ? 20 hours : 2 hours) + 1;
            if (block.timestamp + gap >= at) break;
            _later(gap);
        }
        kvm.warp(at);
    }

    // Catches: a thief with both keys who gets more than the limit of the time before anybody noticed, or keeps the account, against friends who sign
    // twice and otherwise sleep.
    function testFuzz_stolen_key_and_friends_who_sign_twice(uint256 seed) public {
        _seed = seed;
        uint256 start = block.timestamp;
        _thiefActs();
        // The first two answer within the slow wait.
        _thiefUntil(start + 1 + _dice(1 days - 2));
        _yes(shop, _recover(fresh));
        uint256 gone = _stolen();
        require(gone <= 1_000, "more than a day's limit before the claim");
        // The new key takes it some time after the wait. Until it has, the thief can still stop it once.
        uint256 takes = block.timestamp + 3 days + _dice(14 days);
        while (block.timestamp < takes && _claimed()) _thiefUntil(_min(takes, block.timestamp + 6 hours));
        if (!_claimed()) {
            // It was stopped. All three sign, some day before the thief could be through.
            uint256 stopped = keeper.accountOf(safe).frozenUntil - 7 days;
            uint256 answer = stopped + _dice(8 days - 1);
            if (answer > block.timestamp) _thiefUntil(answer);
            // The last one signs before it is handed in, and the thief can do nothing in between that voids it.
            bytes memory everybody = _recoverAll(fresh);
            for (uint256 i; i < 5; ++i) _thiefActs();
            _yes(shop, everybody);
            _thiefUntil(block.timestamp + 14 days + _dice(14 days));
        }
        _yes(fresh, _takeWith(_start()));
        require(_ownerNow() == fresh, "the person didn't get it back");
        // The thief goes on for months. The daily key is the new owner's, who was told to take another one.
        _yes(fresh, abi.encodeCall(AccountKeeper.setDaily, (safe, address(0xDA12))));
        _thiefUntil(block.timestamp + 60 days);
        require(_ownerNow() == fresh, "the thief came back");
        require(_stolen() <= 2_000 && usd.balanceOf(safe) == 1_000_000 - _stolen(), "money left during the dispute");
    }

    // Catches: a thief who hands two of the three signatures in, so that it is a claim that can be stopped, and does so again and again.
    function test_a_thief_can_make_a_strong_claim_a_weak_one_only_once() public {
        uint256 deadline = block.timestamp + 6 days;
        bytes memory everybody = _allSay(fresh, deadline);
        _yes(thief, _friendsSay(0, 1, fresh, deadline, keeper.recoverDigest(safe, fresh, deadline)));
        _yes(owner, _stopCall());
        _no(shop, everybody, NOT_ALLOWED);
        // They sign once more, while the account stays frozen. Two of those are worth nothing to the thief.
        deadline = block.timestamp + 6 days;
        everybody = _allSay(fresh, deadline);
        _no(thief, _friendsSay(0, 1, fresh, deadline, keeper.recoverDigest(safe, fresh, deadline)), TOO_SOON);
        _yes(shop, everybody);
        _no(owner, _stopCall(), DISPUTED);
    }

    // Catches: a stolen key that loses although too few friends stand up, where the page says that the thief wins; and one that wins sooner than it says.
    function test_stolen_key_and_only_two_friends_ends_with_the_key() public {
        _yes(shop, _recover(fresh));
        _yes(owner, _stopCall());
        bytes memory all = abi.encodeCall(AccountKeeper.leave, (safe, thief));
        _later(7 days - 1);
        _no(owner, all, DISPUTED);
        _later(1);
        _yes(owner, all);
        _later(1 days);
        _no(shop, _recover(fresh), TOO_SOON);
        _yes(owner, all);
        _no(owner, _stopCall(), NOT_YOURS);
        // The same when the person chose that their key has the last word: there is no time to appeal then, for whom it would be.
        safe = _make(keeper, owner);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 0)));
        _yes(shop, _recoverAll(fresh));
        _yes(owner, _stopCall());
        _yes(owner, abi.encodeCall(AccountKeeper.leave, (safe, thief)));
        _later(1 days);
        _yes(owner, abi.encodeCall(AccountKeeper.leave, (safe, thief)));
    }

    /// Whatever two bad friends, their own new key and a stranger can do.
    function _badActs(uint256 many) private {
        uint256 what = _dice(6);
        if (what == 0) _as(thief, _recover(thief));
        else if (what == 1) _as(thief, _recover(_thief2));
        else if (what == 2) _as(_dice(2) == 0 ? thief : _thief2, _takeCall());
        else if (what == 3) _as(thief, _stand(_dice(2)));
        else if (what == 4 && many == 3) _as(thief, _recoverAll(thief));
        else _as(thief, _payCall(thief, 1));
    }

    function _badUntil(uint256 at, uint256 many) private {
        while (block.timestamp < at) {
            _badActs(many);
            uint256 gap = _dice(12 hours) + 1;
            if (block.timestamp + gap >= at) break;
            _later(gap);
        }
        kvm.warp(at);
    }

    /// Stops what can be stopped, and otherwise asks for other friends, or confirms them. True: they are gone.
    function _ownerLooks() private returns (bool) {
        if (_claimed()) _as(owner, _stopCall());
        if (!keeper.disputed(safe)) _as(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0)));
        return keeper.accountOf(safe).guardians.length == 0;
    }

    // Catches: two bad friends who take the account from an owner who looks once in three days, or hold it up for longer than a few weeks.
    function testFuzz_held_key_and_two_bad_friends(uint256 seed) public {
        _seed = seed;
        uint256 start = block.timestamp;
        bool gone;
        while (!gone) {
            _badUntil(block.timestamp + _dice(3 days - 1) + 1, 2);
            gone = _ownerLooks();
            require(_ownerNow() == owner, "the owner lost it");
            require(block.timestamp - start <= 3 weeks, "held up for too long");
        }
        _badUntil(block.timestamp + 60 days, 2);
        require(_ownerNow() == owner && usd.balanceOf(safe) == 1_000_000, "they got something");
        _yes(owner, _payCall(shop, 400));
    }

    // Catches: friends who were all fooled into naming a thief, with an owner who is awake, holds the key and gets one of them to see it.
    function testFuzz_held_key_and_all_friends_fooled_until_one_turns(uint256 seed) public {
        _seed = seed;
        _yes(thief, _recoverAll(thief));
        _no(owner, _stopCall(), DISPUTED);
        uint256 turns = block.timestamp + _dice(11 days);
        _badUntil(turns, 2);
        _yes(shop, _stand(2));
        bool gone;
        while (!gone) {
            _badUntil(block.timestamp + _dice(3 days - 1) + 1, 2);
            gone = _ownerLooks();
            require(_ownerNow() == owner, "the owner lost it");
            require(block.timestamp - turns <= 3 weeks, "held up for too long");
        }
        require(usd.balanceOf(safe) == 1_000_000, "money left");
    }

    // Catches: an owner whose key stops what it can't, a long wait that is shorter than it says, and money that leaves in it.
    function testFuzz_held_key_and_all_friends_against_it(uint256 seed) public {
        _seed = seed;
        _yes(shop, _recoverAll(fresh));
        uint256 ready = block.timestamp + 14 days;
        _no(fresh, _takeCall(), TOO_SOON);
        _thiefUntil(ready - 1); // the owner tries whatever the key can do
        _no(fresh, _takeCall(), TOO_SOON);
        _later(1 + _dice(14 days - 1));
        _yes(fresh, _takeCall());
        require(_ownerNow() == fresh && usd.balanceOf(safe) == 1_000_000, "it ended otherwise");
    }

    // Catches: a key that is said to have the last word and hasn't: all friends together, for as long as they like.
    function testFuzz_a_key_with_the_last_word_keeps_the_account(uint256 seed) public {
        _seed = seed;
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 0)));
        uint256 end = block.timestamp + 70 days;
        while (block.timestamp < end) {
            _badUntil(block.timestamp + _dice(3 days - 1) + 1, 3);
            if (_claimed()) {
                _yes(owner, _stopCall());
                require(!keeper.disputed(safe), "frozen although nobody can appeal");
            }
            _yes(owner, _payCall(shop, 1));
        }
        require(_ownerNow() == owner, "the owner lost it");
    }

    // Catches: an owner who sleeps through the whole wait and is said to lose it, and one who wakes a second before it ends and still does.
    function test_held_key_asleep_or_just_awake() public {
        _yes(shop, _recover(thief));
        _later(3 days - 1);
        _no(thief, _takeCall(), TOO_SOON);
        _yes(owner, _stopCall());
        _later(7 days);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3)));
        _yes(shop, _recover(thief)); // the same ones, named again, may claim again
        _later(3 days);
        _yes(thief, _takeCall());
    }

    // Catches: a time to appeal that goes on although a friend's word made every appeal impossible, and one that ends although none did.
    function test_the_freeze_after_a_stop_ends_as_soon_as_a_friend_stands_with_the_owner() public {
        _yes(shop, _recover(thief));
        _yes(owner, _stopCall());
        _no(owner, _payCall(shop, 1), DISPUTED);
        (address[] memory nobody, bytes[] memory nothing) = (new address[](0), new bytes[](0));
        _yes(thief, abi.encodeCall(AccountKeeper.stand, (safe, nobody, nothing)));
        _no(owner, _payCall(shop, 1), DISPUTED);
        _yes(shop, _stand(2));
        _yes(owner, _payCall(shop, 1));
        // While two claim it, a friend's word alone frees nothing: the owner has to say so too.
        safe = _make(keeper, owner);
        _yes(shop, _recover(thief));
        _yes(shop, _stand(2));
        _no(daily, _payCall(shop, 1), DISPUTED);
        _yes(owner, _stopCall());
        require(!keeper.disputed(safe), "still frozen");
    }

    // Catches: a new key that has the account before the wait is over, by saying that it was the owner's own; and a claim for nobody or for the owner of now.
    function test_a_claimed_key_has_no_other_way_in() public {
        _no(shop, _recover(address(0)), NOT_ALLOWED);
        _no(shop, _recover(owner), NOT_ALLOWED);
        _yes(shop, _recover(fresh));
        _no(fresh, _acceptCall(), NOT_YOURS);
        _no(fresh, _takeCall(), TOO_SOON);
        _later(3 days);
        _no(fresh, _acceptCall(), NOT_YOURS);
        _yes(fresh, _takeCall());
    }

    // Catches: a friend's word for the owner that is kept and used in a later claim, or for another account of the same friends.
    function test_a_word_for_the_owner_is_good_for_one_account_and_one_claim() public {
        address other = _make(keeper, owner);
        (address[] memory one, bytes[] memory said) = (new address[](1), new bytes[](1));
        (one[0], said[0]) = (friends[2], _signed(friendKey[2], keeper.standDigest(other)));
        _no(thief, abi.encodeCall(AccountKeeper.stand, (safe, one, said)), NOT_ALLOWED);
        bytes memory early = _stand(2);
        _yes(shop, _recoverAll(thief));
        _no(thief, early, NOT_ALLOWED);
        _no(owner, _stopCall(), DISPUTED);
        // Control
        _yes(shop, _stand(2));
        _yes(owner, _stopCall());
    }

    // Catches: friends who used up what they had, and a freeze after it that waits for nobody.
    function test_after_the_third_time_nothing_is_frozen_for_nobody() public {
        (address[] memory five, uint256[] memory keys) = _five();
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, five, 3, 4)));
        for (uint256 i; i < 3; ++i) {
            _yes(shop, _name(five, keys, 15));
            _yes(thief, _standsOf(five[0], keys[0]));
            _yes(owner, _stopCall());
            require(keeper.disputed(safe) == (i < 2), "frozen for nobody, or not for the fifth friend");
        }
    }

    // Catches: guardians named anew, the same ones or others, who inherit what was used up or said before them.
    function test_guardians_named_anew_begin_from_nothing() public {
        for (uint256 round; round < 2; ++round) {
            for (uint256 i; i < 3; ++i) {
                _yes(shop, _recoverAll(fresh));
                _yes(thief, _stand(2));
                _yes(owner, _stopCall());
            }
            _no(shop, _recoverAll(fresh), TOO_SOON);
            _no(shop, _recover(fresh), TOO_SOON);
            _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3)));
            require(keeper.accountOf(safe).turned == 0, "somebody stands with the owner who never said so");
        }
        _yes(shop, _recover(fresh));
    }

    // Catches: a try from long ago that is still counted, although there was a long peace since.
    function test_a_claim_that_ran_out_long_ago_takes_no_try_away() public {
        _yes(shop, _recoverAll(fresh));
        _later(58 days);
        _yes(shop, _recover(fresh));
        _yes(owner, _stopCall());
        for (uint256 i; i < 3; ++i) {
            _yes(shop, _recoverAll(fresh));
            _yes(thief, _stand(2));
            _yes(owner, _stopCall());
        }
        _no(shop, _recoverAll(fresh), TOO_SOON);
    }

    // Catches: a friend who was wrong about whom to stand with and can't take it back, and friends who go back and forth for ever.
    function test_a_friend_can_change_their_mind_but_not_for_ever() public {
        for (uint256 i; i < 3; ++i) {
            _yes(shop, _recoverAll(fresh));
            _no(owner, _stopCall(), DISPUTED);
            _yes(thief, _stand(2));
            _yes(owner, _stopCall());
            require(!keeper.disputed(safe), "nobody can appeal, and it is frozen");
        }
        _no(shop, _recoverAll(fresh), TOO_SOON);
        // Control: after the long peace they can.
        _later(14 days + 14 days + 30 days - 1);
        _no(shop, _recoverAll(fresh), TOO_SOON);
        _later(1);
        for (uint256 i; i < 3; ++i) {
            _yes(shop, _recoverAll(fresh));
            _yes(thief, _stand(2));
            _yes(owner, _stopCall());
        }
        _no(shop, _recoverAll(fresh), TOO_SOON);
    }

    // Catches: five friends of whom four overrule the key, one of whom works for the thief.
    function test_with_five_friends_one_who_works_for_the_thief_changes_nothing() public {
        (address[] memory five, uint256[] memory keys) = _five();
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, five, 3, 4)));
        _yes(shop, _name(five, keys, 7)); // the first three
        _yes(owner, _stopCall());
        _yes(shop, _name(five, keys, 15)); // the first four, of whom the first is the thief's
        _no(owner, _stopCall(), DISPUTED);
        _yes(thief, _standsOf(five[0], keys[0]));
        _yes(owner, _stopCall());
        _no(owner, _payCall(thief, 1), DISPUTED);
        _yes(shop, _name(five, keys, 30)); // the other four
        _no(owner, _stopCall(), DISPUTED);
        _later(14 days);
        _yes(fresh, _takeCall());
    }

    function _five() private returns (address[] memory five, uint256[] memory keys) {
        (five, keys) = (new address[](5), new uint256[](5));
        for (uint256 i; i < 5; ++i) keys[i] = _key();
        for (uint256 i; i < 5; ++i) {
            for (uint256 j = i + 1; j < 5; ++j) {
                if (kvm.addr(keys[j]) < kvm.addr(keys[i])) (keys[i], keys[j]) = (keys[j], keys[i]);
            }
            five[i] = kvm.addr(keys[i]);
        }
    }

    function _standsOf(address who, uint256 key) private view returns (bytes memory) {
        (address[] memory one, bytes[] memory said) = (new address[](1), new bytes[](1));
        (one[0], said[0]) = (who, _signed(key, keeper.standDigest(safe)));
        return abi.encodeCall(AccountKeeper.stand, (safe, one, said));
    }

    function _name(address[] memory all, uint256[] memory keys, uint256 which) private view returns (bytes memory) {
        uint256 many;
        for (uint256 i; i < all.length; ++i) if (which & (1 << i) != 0) ++many;
        (address[] memory signers, bytes[] memory said) = (new address[](many), new bytes[](many));
        bytes32 digest = keeper.recoverDigest(safe, fresh, block.timestamp + 1 days);
        for (uint256 i = all.length; i > 0; --i) {
            if (which & (1 << (i - 1)) == 0) continue;
            (signers[--many], said[many]) = (all[i - 1], _signed(keys[i - 1], digest));
        }
        return abi.encodeCall(AccountKeeper.recover, (safe, fresh, block.timestamp + 1 days, signers, said));
    }

    // Catches: a dispute that goes on after somebody won it, or settings of the new owner that wait.
    function test_everything_works_in_the_step_that_ends_it() public {
        _yes(shop, _recover(fresh));
        _later(3 days);
        AccountKeeper.Start memory mine = _start();
        mine.overrule = 0;
        _yes(fresh, _takeWith(mine));
        require(!keeper.disputed(safe) && keeper.accountOf(safe).overrule == 0 && keeper.accountOf(safe).era == 1, "not begun anew");
        _yes(daily, _payCall(shop, 400));
        _yes(fresh, _payCall(address(0xB0B), 400));
        _no(owner, _payCall(shop, 1), NOT_YOURS);
        // The claim it came in by is used up, and the next one starts from nothing.
        _yes(shop, _recover(thief));
        _yes(fresh, _stopCall());
        require(!keeper.disputed(safe), "the old choice still counts");
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
