// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {KeeperKit, KeeperVm, kvm} from "./KeeperKit.sol";

/**
 * Who has the account in the end when the owner's key and the guardians disagree, row by row, with three friends of whom two claim it and three overrule
 * the key. That every order of moves ends like this is in AccountKeeperEveryMove.t.sol, by days. Here the sides move at random, at any second, with money
 * in the account and everything else that a key can do.
 *
 *   key       guardians              awake                                   ends with          at the latest after
 *   lost      two sign               nobody                                  the person         the recovery's wait
 *   stolen    two, later all sign    friends in a slow wait, and once more   the person         the time they take, and the long wait
 *                                    before the time to appeal is over
 *   stolen    two sign, never all    thief                                   the thief          the time to appeal, and the slow wait
 *   stolen    key has the last word  thief                                   the thief          the slow wait
 *   stolen    nobody signs           -                                       the thief          the slow wait
 *   copied    all sign               friends                                 the person         the long wait
 *   copied    fewer, or key has the  both                                    nobody             -
 *             last word
 *   held      two are bad            owner once in three days                the owner          the time to appeal
 *   held      two are bad            owner sleeps                            the bad ones       the recovery's wait
 *   held      all are fooled         owner, and one sees it                  the owner          the time until they see it, and that to appeal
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
        _thiefUntil(start + 1 + _dice(SLOW - 2));
        _yes(shop, _recover(fresh));
        uint256 gone = _stolen();
        require(gone <= 1_000 * (1 + (block.timestamp - start) / 1 days), "more than the limit of each day before the claim");
        // The new key takes it some time after the wait. Until it has, the thief can still stop it once.
        uint256 takes = block.timestamp + 3 days + _dice(14 days);
        while (block.timestamp < takes && _claimed()) _thiefUntil(_min(takes, block.timestamp + 6 hours));
        if (!_claimed()) {
            // It was stopped. All three sign, some day while it is still frozen.
            uint256 stopped = keeper.accountOf(safe).frozenUntil - 7 days;
            uint256 answer = stopped + _dice(7 days);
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
        require(_stolen() == gone && usd.balanceOf(safe) == 1_000_000 - _stolen(), "money left during the dispute");
    }

    // Catches: a signature for a claim that the key can stop, handed in as one that it can't, and the other way round.
    function test_a_friend_signs_which_kind_of_claim_it_is() public {
        uint256 deadline = block.timestamp + 6 days;
        bytes32 strong = keeper.recoverDigest(safe, fresh, true, deadline);
        _no(thief, _friendsSay(0, 1, fresh, deadline, strong), NOT_ALLOWED);
        bytes memory everybody = _allSay(fresh, deadline);
        // The first two do claim it, and the key stops that. What all of them signed for the claim before is void, and what they sign now isn't.
        _yes(shop, _recover(fresh));
        _no(shop, everybody, NOT_ALLOWED);
        everybody = _allSay(fresh, deadline);
        _yes(owner, _stopCall());
        _no(shop, _recover(fresh), TOO_SOON);
        _yes(shop, everybody);
        _no(owner, _stopCall(), DISPUTED);
        // Two are too few for it, also when they say so.
        safe = _make(keeper, owner);
        (address[] memory two, bytes[] memory said) = (new address[](2), new bytes[](2));
        (two[0], two[1]) = (friends[0], friends[1]);
        strong = keeper.recoverDigest(safe, fresh, true, deadline);
        (said[0], said[1]) = (_signed(friendKey[0], strong), _signed(friendKey[1], strong));
        _no(shop, abi.encodeCall(AccountKeeper.recover, (safe, fresh, true, deadline, two, said)), NOT_ALLOWED);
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
        _later(SLOW);
        _no(shop, _recover(fresh), TOO_SOON);
        _yes(owner, all);
        _no(owner, _stopCall(), NOT_YOURS);
        // The same when the person chose that their key has the last word: there is no time to appeal then, for whom it would be.
        safe = _make(keeper, owner);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 0)));
        _no(shop, _recoverAll(fresh), NOT_ALLOWED);
        _yes(shop, _recover(fresh));
        _yes(owner, _stopCall());
        _yes(owner, abi.encodeCall(AccountKeeper.leave, (safe, thief)));
        _later(SLOW);
        _yes(owner, abi.encodeCall(AccountKeeper.leave, (safe, thief)));
    }

    /// Whatever two bad friends, their own new key and a stranger can do.
    function _badActs(uint256 many) private {
        uint256 what = _dice(6);
        if (what == 0) _as(thief, _recover(thief));
        else if (what == 1) _as(thief, _recover(_thief2));
        else if (what == 2) _as(_dice(2) == 0 ? thief : _thief2, _takeCall());
        else if (what == 3) _as(thief, _allButOne());
        else if (what == 4 && many == 3) _as(thief, _recoverAll(thief));
        else _as(thief, _payCall(thief, 1));
    }

    /// The two bad ones say that they want to overrule the key.
    function _allButOne() private view returns (bytes memory) {
        (address[] memory two, bytes[] memory said) = (new address[](2), new bytes[](2));
        bytes32 digest = keeper.recoverDigest(safe, thief, true, block.timestamp + 1 days);
        for (uint256 i; i < 2; ++i) (two[i], said[i]) = (friends[i], _signed(friendKey[i], digest));
        return abi.encodeCall(AccountKeeper.recover, (safe, thief, true, block.timestamp + 1 days, two, said));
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
            require(block.timestamp - start <= 4 weeks, "held up for too long");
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
        _yes(owner, _stopWithFriend(2));
        bool gone;
        while (!gone) {
            _badUntil(block.timestamp + _dice(3 days - 1) + 1, 2);
            gone = _ownerLooks();
            require(_ownerNow() == owner, "the owner lost it");
            require(block.timestamp - turns <= 4 weeks, "held up for too long");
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

    // Catches: a time to appeal that ends early, starts again with every stop, or is there although nobody could appeal.
    function test_the_time_after_a_stop_is_one_week_and_no_more() public {
        _yes(shop, _recover(thief));
        _yes(owner, _stopCall());
        uint256 until = block.timestamp + 7 days;
        _later(3 days);
        _yes(owner, _stopWithFriend(2));
        require(keeper.accountOf(safe).frozenUntil == until, "a second stop changed it");
        kvm.warp(until - 1);
        _no(owner, _payCall(shop, 1), DISPUTED);
        _no(daily, _payCall(shop, 1), DISPUTED);
        _later(1);
        _yes(daily, _payCall(shop, 1));
    }

    // Catches: a warning that says nothing leaves although it does, or the other way round, and one that says the key can stop what it can't.
    function test_what_the_warnings_are_made_from_is_true() public {
        kvm.recordLogs();
        _yes(shop, _recover(fresh));
        _yes(owner, _stopCall());
        uint256 until = block.timestamp + 7 days;
        _yes(shop, _recoverAll(fresh));
        _yes(owner, _stopWithFriend(1));
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        require(!a.overrules && !a.byGuardians && a.next == address(0) && a.nextFrom == 0, "something is left of the claim");
        _later(7 days);
        _yes(owner, _stopCall());
        KeeperVm.Log[] memory logs = kvm.getRecordedLogs();
        require(logs.length == 5, "more or fewer than that happened");
        (uint256 from, bool byGuardians, bool overrules) = abi.decode(logs[0].data, (uint256, bool, bool));
        require(from == until - 4 days && byGuardians && !overrules, "the first claim");
        require(abi.decode(logs[1].data, (uint256)) == until, "the stop");
        (from, byGuardians, overrules) = abi.decode(logs[2].data, (uint256, bool, bool));
        require(from == until + 7 days && byGuardians && overrules, "the claim that overrules");
        require(abi.decode(logs[3].data, (uint256)) == until, "the stop with a friend");
        require(abi.decode(logs[4].data, (uint256)) == 0, "nothing was disputed any more");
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

    // Catches: a friend's word for the owner that is kept and used in a later claim, for another account of the same friends, or by somebody else's key.
    function test_a_word_for_the_owner_is_good_for_one_account_and_one_claim() public {
        address first = safe;
        address other = _make(keeper, owner);
        bytes memory early = _stopWithFriend(2);
        _yes(shop, _recoverAll(thief));
        _no(owner, early, DISPUTED);
        _no(owner, _stopCall(), DISPUTED);
        (address[] memory one, bytes[] memory said) = (new address[](1), new bytes[](1));
        (one[0], said[0]) = (friends[2], _signed(friendKey[2], keeper.standDigest(other, block.timestamp + 1 days)));
        _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, block.timestamp + 1 days, one, said)), DISPUTED);
        _no(thief, _stopWithFriend(2), NOT_YOURS);
        _no(friends[2], _stopWithFriend(2), NOT_YOURS);
        bytes memory now_ = _stopWithFriend(2);
        _yes(owner, now_);
        // They claim it again, all of them: the word from before is worth nothing in that.
        _yes(shop, _recoverAll(thief));
        _no(owner, now_, DISPUTED);
        _yes(owner, _stopWithFriend(2));
        require(safe == first && _ownerNow() == owner, "another account");
    }

    // Catches: signatures from before that still count once the account has another owner or other guardians, in each of the ways it can get them.
    function test_nothing_signed_before_counts_for_a_new_owner_or_new_guardians() public {
        // The guardians were set again. They sign a day before, so that not one of these has run out.
        bytes memory change = abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3));
        _yes(owner, change);
        _later(SLOW - 1 days);
        uint256 deadline = block.timestamp + 7 days;
        bytes32[3] memory old = _everythingFor(thief, deadline);
        _later(1 days);
        _yes(owner, change);
        _allVoid(old, deadline, owner);
        // The owner took another key.
        change = abi.encodeCall(AccountKeeper.setOwner, (safe, fresh));
        _yes(owner, change);
        _later(SLOW - 1 days);
        deadline = block.timestamp + 7 days;
        old = _everythingFor(thief, deadline);
        _later(1 days);
        _yes(owner, change);
        _yes(fresh, _acceptCall());
        _allVoid(old, deadline, fresh);
        // The friends brought somebody back, who keeps the same friends.
        _yes(shop, _recover(owner));
        old = _everythingFor(thief, deadline);
        _later(3 days);
        _yes(owner, _takeWith(_start()));
        _allVoid(old, deadline, owner);
        // The heir came.
        _later(SILENCE);
        _yes(heir, abi.encodeCall(AccountKeeper.inherit, (safe)));
        _later(29 days);
        deadline = block.timestamp + 7 days;
        old = _everythingFor(thief, deadline);
        _later(1 days);
        AccountKeeper.Start memory mine = _start();
        mine.heir = address(0);
        _yes(heir, _takeWith(mine));
        _allVoid(old, deadline, heir);
        // Control: what they sign now does.
        _yes(shop, _friendsSay(0, 1, thief, deadline, keeper.recoverDigest(safe, thief, false, deadline)));
    }

    function _everythingFor(address who, uint256 deadline) private view returns (bytes32[3] memory all) {
        all = [keeper.recoverDigest(safe, who, false, deadline), keeper.recoverDigest(safe, who, true, deadline), keeper.standDigest(safe, deadline)];
    }

    function _allVoid(bytes32[3] memory old, uint256 deadline, address by) private {
        _no(thief, _friendsSay(0, 1, thief, deadline, old[0]), NOT_ALLOWED);
        bytes[] memory said = new bytes[](3);
        for (uint256 i; i < 3; ++i) said[i] = _signed(friendKey[i], old[1]);
        _no(thief, abi.encodeCall(AccountKeeper.recover, (safe, thief, true, deadline, friends, said)), NOT_ALLOWED);
        require(keeper.standDigest(safe, deadline) != old[2], "the word for the owner still counts");
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        require(a.owner == by && !a.byGuardians && !a.overrules && a.next == address(0) && !keeper.disputed(safe), "something is left of it");
    }

    // Catches: a key that is lost as well during the long wait, and friends who can't name another one before the thief goes on; and a claim that names
    // another one without beginning its wait anew, or that a quorum can put in the place of one.
    function test_all_friends_may_name_another_key_meanwhile() public {
        address third = kvm.addr(_key());
        _yes(shop, _recoverAll(fresh));
        _later(13 days);
        _no(shop, _recover(third), TOO_SOON);
        _yes(shop, _recoverAll(third));
        _later(1 days);
        _no(fresh, _takeCall(), NOT_YOURS);
        _no(third, _takeCall(), TOO_SOON);
        _no(owner, _stopCall(), DISPUTED);
        _later(13 days);
        _yes(third, _takeCall());
        // When nobody takes it, a quorum waits for a long peace and all of them don't.
        safe = _make(keeper, owner);
        usd.mint(safe, 1_000);
        _yes(shop, _recoverAll(fresh));
        _later(28 days);
        _no(fresh, _takeCall(), NOT_YOURS);
        _yes(owner, _payCall(shop, 1));
        _later(30 days - 1);
        _no(shop, _recover(fresh), TOO_SOON);
        _yes(shop, _recoverAll(fresh));
        safe = _make(keeper, owner);
        _yes(shop, _recoverAll(fresh));
        _later(58 days);
        _yes(shop, _recover(fresh));
    }

    // Catches: a copied key with which either of the two gets out against the other, and friends who can't end that.
    function test_a_copied_key_is_stuck_until_all_friends_sign() public {
        address person = kvm.addr(_key());
        bytes memory out = abi.encodeCall(AccountKeeper.leave, (safe, person));
        bytes memory away = abi.encodeCall(AccountKeeper.leave, (safe, thief));
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(0, 0))));
        for (uint256 i; i < 200; ++i) {
            _yes(owner, out);
            _yes(owner, away);
            _later(SLOW - 1);
            _yes(owner, _stopCall());
            if (keeper.accountOf(safe).byGuardians || i % 70 != 0) continue;
            _yes(shop, _recover(fresh));
            _yes(owner, _stopCall());
            _later(7 days);
        }
        _no(heir, abi.encodeCall(AccountKeeper.inherit, (safe)), TOO_SOON);
        require(_ownerNow() == owner && usd.balanceOf(safe) == 1_000_000, "one of them got something");
        _yes(shop, _recoverAll(fresh));
        _no(owner, _stopCall(), DISPUTED);
        _later(14 days);
        _yes(fresh, _takeCall());
    }

    // Catches: a second in which something can still be done in one way and not in another.
    function test_what_can_be_done_for_two_weeks_ends_in_the_same_second() public {
        for (uint256 i; i < 2; ++i) {
            safe = _make(keeper, owner);
            _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
            _later(14 days - 1 + i);
            require(_as(fresh, _acceptCall()) == (i == 0), "accept");
            safe = _make(keeper, owner);
            _yes(shop, _recover(fresh));
            _later(17 days - 1 + i);
            require(_as(fresh, _takeCall()) == (i == 0), "take");
            safe = _make(keeper, owner);
            usd.mint(safe, 5_000);
            _yes(owner, _payLater(shop, 5_000));
            _later(SLOW + 14 days - 1 + i);
            uint256 had = usd.balanceOf(shop);
            _yes(owner, _payLater(shop, 5_000));
            require((usd.balanceOf(shop) == had + 5_000) == (i == 0), "pay");
            // A signature ends in the second it names, too.
            uint256 deadline = block.timestamp + 5;
            _later(4 + i);
            require(_as(shop, _friendsSay(0, 1, thief, deadline, keeper.recoverDigest(safe, thief, false, deadline))) == (i == 0), "deadline");
        }
    }

    // Catches: five friends of whom four overrule the key, one of whom works for the other side: for a thief, or for four who are fooled.
    function test_with_five_friends_one_who_says_both_changes_nothing() public {
        (address[] memory five, uint256[] memory keys) = _five();
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, five, 3, 4)));
        _yes(shop, _name(five, keys, 7, false)); // the first three
        _yes(owner, _stopCall());
        _yes(shop, _name(five, keys, 15, true)); // the first four, of whom the first is the thief's
        _no(owner, _stopCall(), DISPUTED);
        for (uint256 i; i < 5; ++i) _no(owner, _standsOf(five, keys, 1 << i), DISPUTED);
        _yes(shop, _name(five, keys, 30, true)); // the other four
        _no(owner, _standsOf(five, keys, 1), DISPUTED);
        // Two of five are enough: the rest are three then.
        _yes(owner, _standsOf(five, keys, 17));
        _no(owner, _payCall(thief, 1), DISPUTED);
        _yes(shop, _name(five, keys, 30, true));
        _later(14 days);
        _yes(fresh, _takeCall());
    }

    // Catches: a friend who counts twice, a stranger who counts at all, and a wrong signature that counts.
    function test_who_counts_for_the_owner() public {
        _yes(shop, _recoverAll(fresh));
        uint256 deadline = block.timestamp + 3 days;
        bytes32 digest = keeper.standDigest(safe, deadline);
        (address[] memory who, bytes[] memory said) = (new address[](1), new bytes[](1));
        (who[0], said[0]) = (thief, _signed(thiefKey, digest));
        _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, deadline, who, said)), DISPUTED);
        (who[0], said[0]) = (friends[0], _signed(friendKey[1], digest));
        _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, deadline, who, said)), DISPUTED);
        _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, deadline, who, new bytes[](0))), NOT_ALLOWED);
        (address[] memory five, uint256[] memory keys) = _five();
        safe = _make(keeper, owner);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, five, 3, 4)));
        deadline = block.timestamp + 3 days;
        _yes(shop, _name(five, keys, 30, true));
        digest = keeper.standDigest(safe, deadline);
        (who, said) = (new address[](2), new bytes[](2));
        (who[0], who[1], said[0], said[1]) = (five[1], five[1], _signed(keys[1], digest), _signed(keys[1], digest));
        _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, deadline, who, said)), NOT_ALLOWED);
    }

    // Catches: a word for the owner that is still good after a week, or that was signed for longer ahead than that.
    function test_a_word_for_the_owner_runs_out() public {
        _yes(shop, _recoverAll(thief));
        uint256 deadline = block.timestamp + 7 days;
        _no(owner, _stopWithFriend(0, deadline + 1), DISPUTED);
        bytes memory word = _stopWithFriend(0, deadline);
        _later(7 days);
        _no(owner, word, DISPUTED);
        // Control: in the second before, and one that is signed now.
        kvm.warp(deadline - 1);
        _yes(owner, word);
        _yes(shop, _recoverAll(thief));
        _later(13 days);
        _yes(owner, _stopWithFriend(0));
        // With nothing to overrule the key alone does it, whatever is handed in with that.
        _yes(owner, abi.encodeCall(AccountKeeper.stop, (safe, 0, friends, new bytes[](3))));
    }

    // Catches: one signature that isn't good any more, or a stranger's, which spoils enough good ones; and one of those that counts.
    function test_what_does_not_count_spoils_nothing() public {
        (address[] memory five, uint256[] memory keys) = _five();
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, five, 3, 4)));
        uint256 deadline = block.timestamp + 1 days;
        for (uint256 good = 2; good <= 4; ++good) {
            (address[] memory who, bytes[] memory said) = _sign(five, keys, 31, keeper.recoverDigest(safe, fresh, good == 4, deadline));
            // The last is no guardian any more, and the ones before it signed something else.
            address stranger = address(type(uint160).max);
            who[4] = stranger;
            for (uint256 i = good; i < 4; ++i) said[i] = _signed(keys[i], bytes32(i));
            bytes memory call = abi.encodeCall(AccountKeeper.recover, (safe, fresh, good == 4, deadline, who, said));
            if (good == 2) _no(shop, call, NOT_ALLOWED);
            else _yes(shop, call);
        }
        // Two for the owner are enough beside one that is spoiled, and one is not.
        for (uint256 good = 1; good <= 2; ++good) {
            (address[] memory who, bytes[] memory said) = _sign(five, keys, 7, keeper.standDigest(safe, deadline));
            for (uint256 i = good; i < 3; ++i) said[i] = "";
            bytes memory call = abi.encodeCall(AccountKeeper.stop, (safe, deadline, who, said));
            if (good == 1) _no(owner, call, DISPUTED);
            else _yes(owner, call);
        }
    }

    // Catches: a choice in which enough honest friends can be forestalled, because the rest of them are enough to claim it, or in which two groups
    // without anybody in common can both overrule the key and take the account from each other for ever.
    function test_the_rest_are_never_enough_to_claim_it() public {
        for (uint256 many = 3; many <= 10; ++many) {
            address[] memory all = new address[](many);
            for (uint256 i; i < many; ++i) all[i] = address(uint160(0x7000 + i));
            for (uint8 quorum = 2; quorum < many; ++quorum) {
                for (uint8 overrule = 1; overrule <= many + 1; ++overrule) {
                    AccountKeeper.Start memory s = _start();
                    (s.guardians, s.threshold, s.overrule) = (all, quorum, overrule);
                    bool good = overrule > quorum && overrule <= many && quorum + overrule > many;
                    require(_as(owner, abi.encodeCall(AccountKeeper.make, (s, uint256(keccak256(abi.encode(many, quorum, overrule)))))) == good, "another choice");
                    // Then no two groups can both overrule it.
                    require(!good || 2 * uint256(overrule) > many, "two halves");
                }
            }
        }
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

    /// The owner's key stops it together with these ones, one bit each.
    function _standsOf(address[] memory all, uint256[] memory keys, uint256 which) private view returns (bytes memory) {
        uint256 deadline = block.timestamp + 1 days;
        (address[] memory signers, bytes[] memory said) = _sign(all, keys, which, keeper.standDigest(safe, deadline));
        return abi.encodeCall(AccountKeeper.stop, (safe, deadline, signers, said));
    }

    function _name(address[] memory all, uint256[] memory keys, uint256 which, bool overrules) private view returns (bytes memory) {
        uint256 deadline = block.timestamp + 1 days;
        (address[] memory signers, bytes[] memory said) = _sign(all, keys, which, keeper.recoverDigest(safe, fresh, overrules, deadline));
        return abi.encodeCall(AccountKeeper.recover, (safe, fresh, overrules, deadline, signers, said));
    }

    function _sign(address[] memory all, uint256[] memory keys, uint256 which, bytes32 digest)
        private
        pure
        returns (address[] memory signers, bytes[] memory said)
    {
        uint256 many;
        for (uint256 i; i < all.length; ++i) if (which & (1 << i) != 0) ++many;
        (signers, said) = (new address[](many), new bytes[](many));
        for (uint256 i = all.length; i > 0; --i) {
            if (which & (1 << (i - 1)) == 0) continue;
            --many;
            (signers[many], said[many]) = (all[i - 1], _signed(keys[i - 1], digest));
        }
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
