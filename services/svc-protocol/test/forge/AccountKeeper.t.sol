// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper, ISafe, ISafeFactory} from "../../contracts/keeper/AccountKeeper.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";
import {ISafeReads, KeeperKit, kvm} from "./KeeperKit.sol";

/// Says no without failing, says nothing, or calls back into the keeper while it is being paid.
contract OddToken {
    bytes private _answer;
    address private _target;
    bytes private _again;
    bool public cameBack;
    uint256 public asked;

    function set(bytes memory answer, address target, bytes memory again) external {
        (_answer, _target, _again) = (answer, target, again);
    }

    function transfer(address, uint256) external returns (bool) {
        ++asked;
        if (_target != address(0)) (cameBack, ) = _target.call(_again);
        bytes memory a = _answer;
        assembly {
            return(add(a, 32), mload(a))
        }
    }
}

/// A shop that is also the daily key: while it is paid it asks to be paid again.
contract GreedyShop {
    AccountKeeper private immutable _keeper;
    address private _safe;
    uint256 public got;

    constructor(AccountKeeper keeper) {
        _keeper = keeper;
    }

    function rob(address safe, uint256 amount) external {
        _safe = safe;
        _keeper.pay(safe, address(0), address(this), amount);
    }

    receive() external payable {
        got += msg.value;
        try _keeper.pay(_safe, address(0), address(this), msg.value) {} catch {}
    }
}

/// A guardian that is a contract, such as a passkey signer.
contract SigningContract {
    address private immutable _key;

    constructor(address key) {
        _key = key;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        (bytes32 r, bytes32 s, uint8 v) = (bytes32(signature[:32]), bytes32(signature[32:64]), uint8(signature[64]));
        return ecrecover(hash, v, r, s) == _key ? this.isValidSignature.selector : bytes4(0);
    }
}

/// The owner loses the key, a friend turns bad, the heir can't wait, a thief holds a key, and we are the enemy. Each attack has a control that passes.
contract AccountKeeperTest is KeeperKit {
    bytes4 private immutable NOT_YOURS = AccountKeeper.NotYours.selector;
    bytes4 private immutable NOT_ALLOWED = AccountKeeper.NotAllowed.selector;
    bytes4 private immutable TOO_SOON = AccountKeeper.TooSoon.selector;
    bytes4 private immutable OVER = AccountKeeper.OverLimit.selector;
    bytes4 private immutable NOT_PAID = AccountKeeper.NotPaid.selector;
    bytes4 private immutable DISPUTED = AccountKeeper.Disputed.selector;

    // ── The whole story ─────────────────────────────────────────────────────

    // Catches: a person who lost their key not getting back in, or any right of the old keys living on afterwards.
    function test_lost_key_back_through_friends_and_every_old_right_is_dead() public {
        bytes memory theft = _payLater(thief, 900_000);
        _yes(owner, theft);
        _yes(daily, _payCall(shop, 100));
        uint256 deadline = block.timestamp + 5 days;
        bytes memory otherVote = _friendsSay(1, 2, thief, deadline, keeper.recoverDigest(safe, thief, false, deadline));

        _yes(thief, _recover(fresh)); // anybody may hand the signatures in
        _later(1 days);
        _no(owner, theft, DISPUTED);
        _no(daily, _payCall(shop, 1), DISPUTED);
        _no(fresh, _takeCall(), TOO_SOON);
        _later(2 days);
        _no(thief, _takeCall(), NOT_YOURS);
        AccountKeeper.Start memory mine = _start();
        mine.daily = address(0xDA12);
        _yes(fresh, _takeWith(mine));

        require(_ownerNow() == fresh, "not the owner");
        _no(owner, theft, NOT_YOURS);
        _no(owner, _payCall(shop, 1), NOT_YOURS);
        _no(daily, _payCall(shop, 1), NOT_YOURS);
        _no(owner, _stopCall(), NOT_YOURS);
        _no(owner, abi.encodeCall(AccountKeeper.alive, (safe)), NOT_YOURS);
        _no(thief, otherVote, NOT_ALLOWED);
        // What the old key asked for is not ripe for the new one either.
        _yes(fresh, theft);
        _no(fresh, theft, TOO_SOON);
        // Control: the new key works.
        _yes(fresh, _payCall(shop, 400));
        require(usd.balanceOf(shop) == 500 && usd.balanceOf(thief) == 0, "wrong amounts");
    }

    // Catches: a thief who made themselves the heir with the stolen key, and inherits years after the friends threw them out.
    function test_an_heir_the_thief_named_is_gone_after_the_recovery() public {
        _slowly(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, thief, 90 days)));
        _yes(shop, _recover(fresh));
        require(keeper.accountOf(safe).heir == thief, "a recovery that may be false already took the heir away");
        _later(3 days);
        _yes(fresh, _takeCall());
        _later(400 days);
        _no(thief, abi.encodeCall(AccountKeeper.inherit, (safe)), NOT_YOURS);
        // Controls: the new owner names an heir again, and an owner who only changes their own key keeps theirs.
        _slowly(fresh, abi.encodeCall(AccountKeeper.setHeir, (safe, heir, SILENCE)));
        _slowly(fresh, abi.encodeCall(AccountKeeper.setOwner, (safe, owner)));
        _yes(owner, _acceptCall());
        require(keeper.accountOf(safe).heir == heir && _ownerNow() == owner, "the heir got lost");
    }

    // ── A thief with the daily key ──────────────────────────────────────────

    // Catches: more than the limit leaving in one payment, in many small ones, or over many addresses.
    function test_daily_key_split_payments_stop_at_the_limit() public {
        _no(daily, _payCall(thief, 401), OVER);
        for (uint256 i; i < 40; ++i) _yes(daily, _payCall(thief, 10));
        _no(daily, _payCall(thief, 1), OVER);
        _yes(daily, _payCall(shop, 400));
        _yes(daily, _payCall(address(0xB0B), 200));
        _no(daily, _payCall(address(0xB0B1), 1), OVER);
        require(usd.balanceOf(safe) == 1_000_000 - 1_000, "the day's limit leaked");
    }

    // Catches: a limit that starts anew at midnight, so that twice the limit leaves within an hour.
    function testFuzz_no_24_hours_hold_more_than_the_limit(uint256 start, uint256 gap) public {
        _later(start % 2 days);
        _yes(daily, _payCall(shop, 400));
        _yes(daily, _payCall(thief, 400));
        gap %= 24 hours;
        _later(gap);
        require(keeper.leftToday(safe, address(usd), address(0xB0B)) == 200, "it started anew too early");
        // Control: a day and three hours after the payments everything is there again.
        _later(27 hours - gap);
        require(keeper.leftToday(safe, address(usd), shop) == 400, "it never came back");
        _yes(daily, _payCall(shop, 400));
    }

    // Catches: a token, or the network's own coin, that nobody set a limit for being free to take.
    function test_daily_key_another_token_has_no_limit_and_so_nothing_leaves() public {
        MockERC20 other = new MockERC20();
        other.mint(safe, 1_000);
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(other), thief, 1)), OVER);
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(0), thief, 1)), OVER);
        // Control
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0), AccountKeeper.Limit(2 ether, 1 ether))));
        _yes(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(0), shop, 1 ether)));
        require(shop.balance == 1 ether, "not paid");
    }

    // Catches: the daily key reaching anything but `pay`, `alive`, which moves and sets nothing, and the one stop.
    function test_daily_key_can_do_nothing_else() public {
        bytes[] memory calls = _ownerCalls();
        bytes32 here = keccak256(abi.encodeCall(AccountKeeper.alive, (safe)));
        uint256 refused;
        for (uint256 i; i < calls.length; ++i) {
            if (keccak256(calls[i]) == here) continue;
            _no(daily, calls[i], NOT_YOURS);
            ++refused;
        }
        require(refused == calls.length - 1, "more than one is left out");
        _no(daily, _takeCall(), NOT_YOURS);
        _no(daily, _acceptCall(), NOT_YOURS);
        _no(daily, abi.encodeCall(AccountKeeper.inherit, (safe)), NOT_YOURS);
        // Control: every one of them is the owner's.
        for (uint256 i; i < calls.length; ++i) _yes(owner, calls[i]);
    }

    // Catches: a payment that calls back and is paid before the first one was counted.
    function test_calling_back_while_paid_spends_the_same_limit() public {
        GreedyShop greedy = new GreedyShop(keeper);
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, address(greedy))));
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0), AccountKeeper.Limit(3 ether, 3 ether))));
        greedy.rob(safe, 1 ether);
        require(greedy.got() == 3 ether && safe.balance == 97 ether, "paid past the limit");
    }

    // Catches: money leaving by the Safe itself: a transaction, a module call, or a signature that a token, an exchange or a
    // sign-in would take as the account's own word (permit, transferWithAuthorization). No key of anybody can make one.
    function test_the_safe_takes_no_word_but_the_keepers() public {
        bytes memory pay = abi.encodeCall(MockERC20.transfer, (thief, 1));
        bytes[5] memory words = [
            bytes(""),
            _signed(ownerKey, keccak256("anything")),
            abi.encodePacked(uint256(uint160(address(keeper))), uint256(0), uint8(1)),
            abi.encodePacked(uint256(uint160(address(keeper))), uint256(65), uint8(0), uint256(0)),
            abi.encodePacked(uint256(uint160(owner)), uint256(0), uint8(1))
        ];
        address[3] memory who = [owner, daily, thief];
        for (uint256 i; i < words.length; ++i) {
            for (uint256 j; j < who.length; ++j) {
                kvm.prank(who[j]);
                (bool ok, ) = safe.call(
                    abi.encodeWithSignature(
                        "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
                        address(usd), 0, pay, 0, 0, 0, 0, address(0), address(0), words[i]
                    )
                );
                require(!ok, "the Safe paid");
                kvm.prank(who[j]);
                try ISafeReads(safe).isValidSignature(keccak256("anything"), words[i]) returns (bytes4) {
                    revert("the account signed");
                } catch {}
                kvm.prank(who[j]);
                try ISafeReads(safe).isValidSignature(bytes("anything"), words[i]) returns (bytes4) {
                    revert("the account signed");
                } catch {}
            }
        }
        kvm.prank(owner);
        (bool byModule, ) = safe.call(
            abi.encodeWithSignature("execTransactionFromModule(address,uint256,bytes,uint8)", address(usd), 0, pay, 0)
        );
        require(!byModule, "a stranger is a module");
        require(ISafeReads(safe).getOwners().length == 1 && ISafeReads(safe).getOwners()[0] == address(keeper), "another owner");
        require(usd.balanceOf(thief) == 0, "money left");
    }

    // ── Limits ──────────────────────────────────────────────────────────────

    // Catches: a limit raised without the wait, one lowered only after a wait, and a raise asked for before it was lowered still counting.
    function test_raising_waits_lowering_does_not_and_voids_the_raise() public {
        bytes memory raise = _limit(5_000, 5_000);
        _yes(owner, raise);
        _no(owner, raise, TOO_SOON);
        _no(daily, _payCall(thief, 401), OVER);
        _yes(owner, _limit(0, 0));
        _no(daily, _payCall(thief, 1), OVER);
        _later(SLOW);
        _yes(owner, raise); // only asks again
        _no(daily, _payCall(thief, 1), OVER);
        // Control: it was asked for on top of the lower limit now.
        _later(SLOW);
        _yes(owner, raise);
        _yes(daily, _payCall(shop, 5_000));
    }

    // Catches: raising one of the two limits holding up the other one that is lowered in the same call.
    function test_the_lower_half_of_a_mixed_change_counts_at_once() public {
        _yes(owner, _limit(2_000, 50));
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        require(perDay == 1_000 && perPayee == 50, "not the lower half");
        _later(SLOW);
        _yes(owner, _limit(2_000, 50));
        (perDay, perPayee) = keeper.limitOf(safe, address(usd));
        require(perDay == 2_000 && perPayee == 50, "not the whole");
    }

    // Catches: a payee's own cap that is raised at once, or that opens more than the whole day's limit.
    function test_a_payee_with_a_cap_of_its_own() public {
        bytes memory rent = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 3_000));
        _yes(owner, rent);
        _no(daily, _payCall(shop, 401), OVER);
        _later(SLOW);
        _yes(owner, rent);
        _no(daily, _payCall(shop, 1_001), OVER);
        _yes(daily, _payCall(shop, 1_000));
        _later(27 hours);
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 0)));
        _no(daily, _payCall(shop, 1), OVER);
        _yes(daily, _payCall(address(0xB0B), 400));
    }

    // Catches: a cap whose raise was asked for on top of a higher one still counting after it was lowered.
    function test_lowering_a_cap_voids_its_raise() public {
        bytes memory raise = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 900));
        _yes(owner, raise);
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 0)));
        _later(SLOW);
        _yes(owner, raise);
        _no(daily, _payCall(shop, 1), OVER);
        _later(SLOW);
        _yes(owner, raise);
        _yes(daily, _payCall(shop, 900));
    }

    // Catches: a payee who got a limit of their own at once, and still gets it when the limit for everybody is lowered under it.
    function test_lowering_the_limit_lowers_every_cap_nobody_waited_for() public {
        address rent = address(0x4E47);
        bytes memory usual = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 400));
        _yes(owner, usual);
        _slowly(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), rent, 600)));
        // Lowered at once after the wait, it is still one that somebody waited for.
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), rent, 500)));
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(1_000, 100))));
        _capIs(shop, 100, true);
        _capIs(rent, 500, true);
        _capIs(thief, 100, false);
        _no(daily, _payCall(shop, 101), OVER);
        _yes(daily, _payCall(shop, 100));
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(1_000, 0))));
        _capIs(shop, 0, true);
        // The same cap once more is a raise now, and waits.
        _yes(owner, usual);
        _capIs(shop, 0, true);
        _later(SLOW);
        _yes(owner, usual);
        _capIs(shop, 400, true);
        // And a higher limit for everybody never lifts one that was set lower.
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 0)));
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(1_000, 900))));
        _capIs(thief, 0, true);
        _capIs(shop, 400, true);
    }

    function _capIs(address payee, uint128 perDay, bool own) private view {
        (uint128 cap, bool set) = keeper.capOf(safe, address(usd), payee);
        require(cap == perDay && set == own, "another cap");
    }

    // Catches: somebody who makes the Safe at the address of a person's account first, and so keeps them from ever making one; and a second account
    // out of the same call.
    function test_an_address_in_use_does_not_keep_anybody_from_an_account() public {
        address[] memory only = new address[](1);
        only[0] = address(keeper);
        bytes memory setup = abi.encodeCall(ISafe.setup, (only, 1, address(0), "", keeper.fallbackHandler(), address(0), 0, payable(address(0))));
        ISafeFactory factory = keeper.factory();
        address single = keeper.singleton();
        address there = factory.createProxyWithNonce(single, setup, uint256(keccak256(abi.encode(fresh, uint256(1)))));
        require(!_as(fresh, abi.encodeCall(AccountKeeper.make, (_start(), 1))), "it took over a Safe that somebody else made");
        require(keeper.accountOf(there).owner == address(0) && keeper.heldBy(fresh).length == 0, "half an account");
        _yes(fresh, abi.encodeCall(AccountKeeper.make, (_start(), 2)));
        require(!_as(fresh, abi.encodeCall(AccountKeeper.make, (_start(), 2))), "two accounts out of one");
        require(keeper.heldBy(fresh).length == 1, "not one account");
        // Somebody else's number has nothing to do with it.
        _yes(thief, abi.encodeCall(AccountKeeper.make, (_start(), 1)));
        _yes(thief, abi.encodeCall(AccountKeeper.make, (_start(), 2)));
    }

    // Catches: something that was asked for surviving the owner's stop, or a change to another key without any friends in it.
    function test_nothing_that_waits_survives_a_stop_or_a_new_key() public {
        bytes memory theft = _payLater(thief, 900_000);
        _yes(owner, theft);
        _yes(owner, _stopCall());
        _later(SLOW);
        _yes(owner, theft); // only asks
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
        _yes(fresh, _acceptCall());
        _yes(fresh, theft); // only asks
        require(usd.balanceOf(thief) == 0, "it survived");
        _later(SLOW);
        _yes(fresh, theft);
        require(usd.balanceOf(thief) == 900_000, "the control failed");
    }

    // Catches: a friend's signature that works a second time: to start the wait again, or in the next recovery.
    function test_a_signature_works_once() public {
        bytes memory first = _recover(fresh);
        _yes(shop, first);
        bytes memory second = _recover(thief);
        _no(shop, first, NOT_ALLOWED);
        _later(3 days);
        _yes(fresh, _takeCall());
        kvm.warp(T0 + 1 days); // the same day, so that only its number can refuse it
        _no(shop, second, NOT_ALLOWED);
        // Control: the new owner names the same friends, and they sign anew.
        kvm.warp(T0 + 3 days);
        _slowly(fresh, abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3)));
        _no(shop, first, NOT_ALLOWED);
        _yes(shop, _recover(thief));
    }

    // Catches: a slow payment before its week, twice, long after everybody forgot it, or with another amount.
    function test_a_slow_payment_waits_and_happens_once() public {
        bytes memory house = _payLater(shop, 500_000);
        _yes(owner, house);
        _later(SLOW - 1);
        _no(owner, house, TOO_SOON);
        _later(1);
        _yes(owner, _payLater(shop, 500_001)); // another payment, which only asks
        require(usd.balanceOf(shop) == 0, "paid another amount");
        _yes(owner, house);
        require(usd.balanceOf(shop) == 500_000, "not paid");
        _yes(owner, house); // asks anew
        _later(SLOW + 15 days);
        _yes(owner, house); // forgotten for too long: asks anew
        require(usd.balanceOf(shop) == 500_000, "paid twice");
    }

    // ── A thief with the owner's key ────────────────────────────────────────

    // Catches: the owner's key alone passing the limits. What becomes of it when the friends stand up is in AccountKeeperDispute.t.sol.
    function test_a_stolen_owner_key_alone_waits_for_everything_past_the_limit() public {
        _no(owner, _payCall(thief, 401), OVER);
        bytes memory all = _payLater(thief, 900_000);
        _yes(owner, all);
        _later(SLOW - 1);
        _no(owner, all, TOO_SOON);
        require(usd.balanceOf(thief) == 0, "the thief got it");
        // Control: when nobody answers, the owner does get it.
        _later(1);
        _yes(owner, all);
        require(usd.balanceOf(thief) == 900_000, "the owner is locked out");
    }

    // ── Friends ─────────────────────────────────────────────────────────────

    // Catches: one friend taking the account alone, by signing twice or by naming someone who never signed.
    function test_one_friend_alone_takes_nothing() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes32 digest = keeper.recoverDigest(safe, thief, false, deadline);
        address[] memory one = new address[](1);
        bytes[] memory said = new bytes[](1);
        (one[0], said[0]) = (friends[0], _signed(friendKey[0], digest));
        _no(friends[0], abi.encodeCall(AccountKeeper.recover, (safe, thief, false, deadline, one, said)), NOT_ALLOWED);
        _no(friends[0], _friendsSay(0, 0, thief, deadline, digest), NOT_ALLOWED);
        address[] memory two = new address[](2);
        bytes[] memory both = new bytes[](2);
        (two[0], two[1], both[0], both[1]) = (friends[0], friends[1], said[0], said[0]);
        _no(friends[0], abi.encodeCall(AccountKeeper.recover, (safe, thief, false, deadline, two, both)), NOT_ALLOWED);
        _no(friends[0], _stopCall(), NOT_YOURS);
    }

    // Catches: a stranger's own good signature counting as a friend's.
    function test_a_strangers_signature_counts_for_nothing() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes32 digest = keeper.recoverDigest(safe, thief, false, deadline);
        address[] memory two = new address[](2);
        bytes[] memory both = new bytes[](2);
        bool first = thief < friends[0];
        (two[first ? 0 : 1], both[first ? 0 : 1]) = (thief, _signed(thiefKey, digest));
        (two[first ? 1 : 0], both[first ? 1 : 0]) = (friends[0], _signed(friendKey[0], digest));
        _no(thief, abi.encodeCall(AccountKeeper.recover, (safe, thief, false, deadline, two, both)), NOT_ALLOWED);
    }

    // Catches: one friend who refuses being able to block the others.
    function test_any_two_friends_are_enough() public {
        uint256 deadline = block.timestamp + 1 days;
        for (uint256 i; i < 3; ++i) {
            safe = _make(keeper, owner);
            _yes(shop, _friendsSay(i, (i + 1) % 3, fresh, deadline, keeper.recoverDigest(safe, fresh, false, deadline)));
            require(keeper.accountOf(safe).next == fresh, "not named");
        }
    }

    // Catches: a set of guardians in which one alone could take the account, or in which one alone could block it.
    function test_a_set_in_which_one_decides_is_refused() public {
        address[] memory two = new address[](2);
        (two[0], two[1]) = (friends[0], friends[1]);
        bytes4 no = NOT_ALLOWED;
        address[] memory crowd = new address[](11);
        for (uint160 i; i < 11; ++i) crowd[i] = address(0x1000 + i);
        address[] memory twice = new address[](3);
        (twice[0], twice[1], twice[2]) = (friends[0], friends[0], friends[1]);
        address[] memory withDaily = new address[](3);
        (withDaily[0], withDaily[1], withDaily[2]) = (address(1), address(2), daily);
        bytes[10] memory bad = [
            abi.encodeCall(AccountKeeper.setGuardians, (safe, twice, 2, 0)), // two people who are both needed
            abi.encodeCall(AccountKeeper.setGuardians, (safe, withDaily, 2, 0)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 2)), // a quorum that the owner can't stop
            abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 4)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 1)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, crowd, 2, 0)), // too many to count at a price somebody can pay
            abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 1, 0)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 3, 0)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, two, 2, 0)),
            abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 1, 0))
        ];
        for (uint256 i; i < bad.length; ++i) _yes(owner, bad[i]);
        _later(SLOW);
        for (uint256 i; i < bad.length; ++i) _no(owner, bad[i], no);
        // Control
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0)));
        _no(thief, _recover(fresh), NOT_ALLOWED);
    }

    // Catches: friends who agree on a lie, with an owner who is there but can't stop them.
    function test_the_owner_stops_a_false_attempt() public {
        bytes memory lie = _recover(thief);
        _yes(thief, lie);
        _later(3 days);
        _yes(owner, _stopCall());
        _no(thief, _takeCall(), NOT_YOURS);
        _no(thief, lie, NOT_ALLOWED); // the same signatures don't count again
        _no(thief, _recover(thief), TOO_SOON); // nor do new ones of the two
        require(_ownerNow() == owner, "the owner lost it");
        // Control: once the time to appeal is over everything goes on.
        _later(7 days);
        _yes(daily, _payCall(shop, 1));
    }

    // Catches: a recovery that nobody finishes keeping everything frozen for good.
    function test_an_unfinished_recovery_lapses() public {
        _yes(shop, _recover(fresh));
        _later(17 days - 1);
        _no(daily, _payCall(shop, 1), DISPUTED);
        _later(1);
        _yes(daily, _payCall(shop, 1));
        _no(fresh, _takeCall(), NOT_YOURS);
        _no(shop, _recover(fresh), TOO_SOON);
        // Control: after a long peace they may claim it again.
        _later(30 days);
        _yes(shop, _recover(fresh));
    }

    // Catches: friends stuck with a wrong new address, and two of them shifting the wait again and again by naming another one.
    function test_all_friends_can_correct_the_new_owner_but_two_cannot() public {
        _yes(shop, _recover(thief));
        _later(2 days);
        _no(shop, _recover(fresh), TOO_SOON);
        _yes(shop, _recoverAll(fresh));
        _no(shop, _recover(thief), TOO_SOON);
        _later(14 days - 1);
        _no(thief, _takeCall(), NOT_YOURS);
        _no(fresh, _takeCall(), TOO_SOON);
        _later(1);
        _yes(fresh, _takeCall());
    }

    // Catches: a friend's signature counting for another account, another network, another keeper, another owner, a later time, or a purpose it wasn't made for.
    function test_a_signature_is_good_for_one_thing() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes32 good = keeper.recoverDigest(safe, fresh, false, deadline);
        address other = _make(keeper, thief);
        AccountKeeper second = new AccountKeeper(address(keeper.factory()), keeper.singleton(), keeper.fallbackHandler(), _waits());
        bytes32[6] memory wrong = [
            keeper.standDigest(safe, deadline),
            keeper.recoverDigest(other, fresh, false, deadline),
            second.recoverDigest(safe, fresh, false, deadline),
            keeper.recoverDigest(safe, thief, false, deadline),
            keeper.recoverDigest(safe, fresh, false, deadline + 1),
            keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", good))
        ];
        for (uint256 i; i < wrong.length; ++i) _no(shop, _friendsSay(0, 1, fresh, deadline, wrong[i]), NOT_ALLOWED);
        kvm.chainId(4_217);
        bytes32 elsewhere = keeper.recoverDigest(safe, fresh, false, deadline);
        _no(shop, _friendsSay(0, 1, fresh, deadline, good), NOT_ALLOWED);
        kvm.chainId(31_337);
        _no(shop, _friendsSay(0, 1, fresh, deadline, elsewhere), NOT_ALLOWED);
        uint256 far = block.timestamp + 7 days + 1;
        _no(shop, _friendsSay(0, 1, fresh, far, keeper.recoverDigest(safe, fresh, false, far)), NOT_ALLOWED);
        _later(1 days + 1);
        _no(shop, _friendsSay(0, 1, fresh, deadline, good), NOT_ALLOWED);
        // Control
        kvm.warp(deadline - 1);
        _yes(shop, _friendsSay(0, 1, fresh, deadline, good));
    }

    // Catches: the last second a friend may sign for being refused, though every page and the service say that it counts.
    function test_a_friend_may_sign_for_seven_days() public {
        uint256 deadline = block.timestamp + 7 days;
        _yes(shop, _friendsSay(0, 1, fresh, deadline, keeper.recoverDigest(safe, fresh, false, deadline)));
    }

    // Catches: a digest that leaves out the account, the contract, the network, the number of the claim or what kind it is. A guardian's wallet shows these.
    function test_what_a_guardian_signs_is_exactly_this() public {
        _yes(shop, _recover(fresh)); // so that the number isn't the one of an account that nobody made
        uint256 claims = keeper.accountOf(safe).claims;
        require(claims == 2, "the number of the claim");
        bytes32 kind = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
        bytes32 domain = keccak256(abi.encode(kind, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(keeper)));
        kind = keccak256("Recover(address account,address newOwner,bool overrules,uint256 claim,uint256 deadline)");
        for (uint256 i; i < 2; ++i) {
            bytes32 said = keccak256(abi.encode(kind, safe, thief, i == 1, claims, uint256(77)));
            require(keeper.recoverDigest(safe, thief, i == 1, 77) == keccak256(abi.encodePacked("\x19\x01", domain, said)), "claim");
        }
        bytes32 stands = keccak256(abi.encode(keccak256("StandWithOwner(address account,uint256 claim,uint256 deadline)"), safe, claims, uint256(77)));
        require(keeper.standDigest(safe, 77) == keccak256(abi.encodePacked("\x19\x01", domain, stands)), "stand");
    }

    // Catches: a word for the owner that was meant for another account or another keeper, or a signature for a claim taken as one.
    function test_a_word_for_the_owner_is_good_for_one_thing() public {
        address other = _make(keeper, thief);
        AccountKeeper second = new AccountKeeper(address(keeper.factory()), keeper.singleton(), keeper.fallbackHandler(), _waits());
        uint256 deadline = block.timestamp + 1 days;
        _yes(shop, _recoverAll(fresh));
        (address[] memory one, bytes[] memory said) = (new address[](1), new bytes[](1));
        one[0] = friends[0];
        bytes32[4] memory never = [
            keeper.recoverDigest(safe, fresh, true, deadline),
            keeper.standDigest(other, deadline),
            second.standDigest(safe, deadline),
            keeper.standDigest(safe, deadline + 1)
        ];
        for (uint256 i; i < never.length; ++i) {
            said[0] = _signed(friendKey[0], never[i]);
            _no(owner, abi.encodeCall(AccountKeeper.stop, (safe, deadline, one, said)), DISPUTED);
        }
        _yes(owner, _stopWithFriend(0));
    }

    // Catches: a second device that signs as a contract (a passkey) not counting as a guardian, or counting for whatever it is shown.
    function test_a_guardian_can_be_a_contract() public {
        address passkey = address(new SigningContract(friends[2]));
        address[] memory set = new address[](3);
        (set[0], set[1], set[2]) = (friends[0], friends[1], passkey);
        for (uint256 i = 2; i > 0 && set[i] < set[i - 1]; --i) (set[i], set[i - 1]) = (set[i - 1], set[i]);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, set, 2, 0)));
        uint256 deadline = block.timestamp + 1 days;
        address[] memory signers = new address[](2);
        bytes[] memory said = new bytes[](2);
        bool first = passkey < friends[0];
        (signers[0], signers[1]) = first ? (passkey, friends[0]) : (friends[0], passkey);
        bytes32 bad = keeper.recoverDigest(safe, thief, false, deadline);
        said[first ? 0 : 1] = _signed(friendKey[2], bad);
        bytes32 good = keeper.recoverDigest(safe, fresh, false, deadline);
        said[first ? 1 : 0] = _signed(friendKey[0], good);
        _no(shop, abi.encodeCall(AccountKeeper.recover, (safe, fresh, false, deadline, signers, said)), NOT_ALLOWED);
        said[first ? 0 : 1] = _signed(friendKey[2], good);
        _yes(shop, abi.encodeCall(AccountKeeper.recover, (safe, fresh, false, deadline, signers, said)));
    }

    // ── The heir ────────────────────────────────────────────────────────────

    // Catches: an heir who gets in early, without notice, or whom a stranger can keep out.
    function test_the_heir_waits_for_silence_and_then_for_the_notice() public {
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        _later(uint256(SILENCE) - 1);
        _no(heir, inherit, TOO_SOON);
        _no(heir, _takeCall(), NOT_ALLOWED);
        _later(1);
        _no(thief, inherit, NOT_YOURS);
        _yes(heir, inherit);
        _no(heir, _payCall(heir, 1), NOT_YOURS);
        _later(30 days - 1);
        _no(heir, _takeCall(), TOO_SOON);
        _no(heir, inherit, TOO_SOON);
        _later(1);
        _no(thief, _takeCall(), NOT_YOURS);
        AccountKeeper.Start memory mine = _start();
        (mine.guardians, mine.threshold, mine.overrule, mine.heir) = (new address[](0), 0, 0, address(0));
        _yes(heir, _takeWith(mine));
        require(_ownerNow() == heir, "the heir has nothing");
        require(keeper.accountOf(safe).guardians.length == 0 && keeper.accountOf(safe).threshold == 0, "the friends stayed");
        _no(shop, _recover(thief), NOT_ALLOWED); // the friends were the owner's
        _yes(heir, _payCall(shop, 1));
    }

    // Catches: an owner who is alive and says so in any way, and loses the account all the same.
    function test_any_act_of_the_owner_sends_the_heir_back_to_the_start() public {
        bytes[] memory calls = _ownerCalls();
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        for (uint256 i; i <= calls.length; ++i) {
            _later(SILENCE);
            _yes(heir, inherit);
            _later(30 days);
            _yes(owner, i == 0 ? _payCall(shop, 1) : calls[i - 1]);
            _no(heir, _takeCall(), NOT_ALLOWED);
            _no(heir, inherit, TOO_SOON);
            require(keeper.accountOf(safe).heirFrom == 0, "the notice still runs");
        }
    }

    // Catches: somebody who pays with the everyday wallet alone, and counts as gone.
    function test_paying_with_the_daily_key_keeps_the_heir_out() public {
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        for (uint256 week; week < 52; ++week) {
            _yes(daily, _payCall(shop, 10));
            _later(7 days);
            _no(heir, inherit, TOO_SOON);
            _no(heir, _takeCall(), NOT_ALLOWED);
        }
        _yes(owner, abi.encodeCall(AccountKeeper.alive, (safe)));
        // Away for long, and the heir has asked already: each of the three ends it, and the heir waits all over again.
        bytes[3] memory calls = [_payCall(shop, 10), abi.encodeCall(AccountKeeper.alive, (safe)), abi.encodeCall(AccountKeeper.stopAll, (safe))];
        for (uint256 i; i < 3; ++i) {
            if (i > 0) _yes(owner, calls[1]);
            _later(SILENCE);
            _yes(heir, inherit);
            _later(30 days - 1);
            _yes(daily, calls[i]);
            require(keeper.accountOf(safe).heirFrom == 0, "the notice still runs");
            _later(1);
            _no(heir, _takeCall(), NOT_ALLOWED);
            _later(uint256(SILENCE) - 2);
            _no(heir, inherit, TOO_SOON);
        }
        // Control: after the last of them nobody is there any more.
        _later(1);
        _yes(heir, inherit);
        _later(30 days);
        _yes(heir, _takeCall());
    }

    // Catches: something that goes on paying with the everyday key, and the heir of somebody who died waits for good.
    function test_the_daily_key_says_it_for_a_year_after_the_owners_own() public {
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        _later(DAY);
        // Any use of the owner's key begins the year anew.
        _yes(owner, _payCall(shop, 1));
        uint256 year = block.timestamp + YEAR;
        _later(YEAR - 1);
        _yes(daily, _payCall(shop, 10));
        uint48 last = keeper.accountOf(safe).lastSeen;
        require(last == block.timestamp, "the last second of the year doesn't count");
        bytes[2] memory calls = [_payCall(shop, 10), abi.encodeCall(AccountKeeper.alive, (safe))];
        kvm.warp(year);
        for (uint256 i; i < 2; ++i) _yes(daily, calls[i]);
        // It goes on paying, and says nothing any more.
        while (block.timestamp + 30 days < uint256(last) + SILENCE) {
            _later(30 days);
            _yes(daily, calls[0]);
            _no(heir, inherit, TOO_SOON);
        }
        kvm.warp(uint256(last) + SILENCE - 1);
        _no(heir, inherit, TOO_SOON);
        _later(1);
        _yes(heir, inherit);
        // Nor does it end the notice. The owner's own key does, up to the end, and with that the year begins anew for both.
        for (uint256 i; i < 2; ++i) _yes(daily, calls[i]);
        require(keeper.accountOf(safe).lastSeen == last && keeper.accountOf(safe).heirFrom == block.timestamp + 30 days, "it still counts");
        _later(30 days);
        _yes(owner, calls[1]);
        _no(heir, _takeCall(), NOT_ALLOWED);
        _later(YEAR - 1);
        _yes(daily, calls[0]);
        _later(uint256(SILENCE) - 1);
        _no(heir, inherit, TOO_SOON);
        _later(1);
        _yes(heir, inherit);
        _later(30 days);
        _yes(daily, calls[0]);
        _yes(heir, _takeCall());
        require(_ownerNow() == heir, "the heir has nothing");
    }

    // Catches: a stop that the everyday key can't press any more, once it says nothing about the owner.
    function test_after_the_year_the_daily_key_still_pays_and_stops() public {
        _later(YEAR);
        _yes(daily, _payCall(shop, 10));
        _no(daily, _payCall(shop, 1_001), AccountKeeper.OverLimit.selector);
        _yes(daily, abi.encodeCall(AccountKeeper.stopAll, (safe)));
        _no(daily, _payCall(shop, 10), NOT_YOURS);
        require(keeper.accountOf(safe).lastSeen == T0, "it still says that the owner is there");
    }

    // Catches: a new owner whose year began with the key before theirs.
    function test_a_new_owner_has_a_year_of_their_own() public {
        _later(YEAR);
        _yes(shop, _recover(fresh));
        _later(3 days);
        _yes(fresh, _takeWith(_start()));
        _later(YEAR - 1);
        _yes(daily, _payCall(shop, 10));
        require(keeper.accountOf(safe).lastSeen == block.timestamp, "the year of the key before");
    }

    // Catches: a payment that was refused, or a wallet that pays no more, and the heir of somebody who died waits for good.
    function test_what_is_no_sign_of_life() public {
        bytes memory alive = abi.encodeCall(AccountKeeper.alive, (safe));
        uint48 seen = keeper.accountOf(safe).lastSeen;
        _later(DAY);
        _no(daily, _payCall(shop, 1_001), AccountKeeper.OverLimit.selector);
        address[4] memory others = [thief, heir, friends[0], shop];
        for (uint256 i; i < 4; ++i) _no(others[i], alive, NOT_YOURS);
        require(keeper.accountOf(safe).lastSeen == seen, "somebody else was there");
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, address(0))));
        _no(daily, alive, NOT_YOURS);
    }

    // Catches: an everyday wallet in the wrong hands that friends can't end, now that paying counts as being there.
    function test_friends_end_a_stolen_daily_key_that_keeps_the_heir_out() public {
        bytes memory alive = abi.encodeCall(AccountKeeper.alive, (safe));
        _later(SILENCE);
        _yes(daily, _payCall(thief, 400));
        _no(heir, abi.encodeCall(AccountKeeper.inherit, (safe)), TOO_SOON);
        _yes(shop, _recover(fresh));
        _no(daily, _payCall(thief, 1), DISPUTED);
        _yes(daily, alive);
        _later(3 days);
        _yes(daily, alive);
        AccountKeeper.Start memory mine = _start();
        mine.daily = address(0);
        _yes(fresh, _takeWith(mine));
        _no(daily, alive, NOT_YOURS);
        _no(daily, _payCall(thief, 1), NOT_YOURS);
    }

    // Catches: an heir who takes it from an owner whom the friends are just bringing back.
    function test_an_heir_waits_while_friends_bring_the_owner_back() public {
        bytes memory inherit = abi.encodeCall(AccountKeeper.inherit, (safe));
        _later(SILENCE);
        _yes(heir, inherit);
        _later(29 days);
        _yes(shop, _recover(fresh));
        _later(3 days);
        _no(heir, _takeCall(), DISPUTED);
        _yes(fresh, _takeWith(_start()));
        _no(heir, _takeCall(), NOT_ALLOWED);
        // Control: a recovery that nobody finishes doesn't keep the heir out.
        _no(heir, inherit, TOO_SOON);
        _later(SILENCE);
        _yes(heir, inherit);
        _later(29 days);
        _yes(shop, _recover(thief));
        _later(17 days);
        _yes(heir, _takeCall());
    }

    // Catches: a silence so short that a holiday loses the account, and a daily key that is the heir as well.
    function test_a_short_silence_and_a_daily_heir_are_refused() public {
        bytes memory hasty = abi.encodeCall(AccountKeeper.setHeir, (safe, heir, 90 days - 1));
        bytes memory both = abi.encodeCall(AccountKeeper.setHeir, (safe, daily, 90 days));
        bytes memory fine = abi.encodeCall(AccountKeeper.setHeir, (safe, heir, 90 days));
        _yes(owner, hasty);
        _yes(owner, both);
        _yes(owner, fine);
        _later(SLOW);
        _no(owner, hasty, NOT_ALLOWED);
        _no(owner, both, NOT_ALLOWED);
        _yes(owner, fine);
        _no(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, heir)), NOT_ALLOWED);
        _no(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, friends[0])), NOT_ALLOWED);
        _no(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, owner)), NOT_ALLOWED);
        _yes(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, owner, 90 days)));
        _later(SLOW);
        _no(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, owner, 90 days)), NOT_ALLOWED);
    }

    // Catches: a limit left out at set-up without a word, because one list is longer than the other.
    function test_a_start_with_a_limit_too_many_is_refused() public {
        AccountKeeper.Start memory s = _start();
        s.limits = new AccountKeeper.Limit[](2);
        _no(shop, abi.encodeCall(AccountKeeper.make, (s, 0)), NOT_ALLOWED);
    }

    // ── Us, and everybody else ──────────────────────────────────────────────

    // Catches: any call by which whoever put the contract there, or a stranger, moves money or changes who owns the account.
    function testFuzz_a_stranger_changes_nothing(address who, uint8 which, address a, uint256 n) public {
        kvm.assume(who != owner && who != daily && who != heir && who != address(0));
        if (which % 2 == 0) who = address(this); // it put the contract there
        bytes32 before = keccak256(abi.encode(keeper.accountOf(safe), usd.balanceOf(safe), safe.balance));
        bytes[] memory calls = _ownerCalls();
        _no(who, calls[which % calls.length], NOT_YOURS);
        _no(who, abi.encodeCall(AccountKeeper.pay, (safe, address(usd), a, n)), NOT_YOURS);
        _no(who, _takeCall(), NOT_YOURS);
        _no(who, _acceptCall(), NOT_YOURS);
        _no(who, abi.encodeCall(AccountKeeper.inherit, (safe)), NOT_YOURS);
        // Nor is there anybody whose account is one that was never made.
        address nobodys = address(uint160(n));
        if (nobodys != safe) {
            _no(who, abi.encodeCall(AccountKeeper.alive, (nobodys)), NOT_YOURS);
            _no(who, abi.encodeCall(AccountKeeper.pay, (nobodys, address(usd), a, 0)), NOT_YOURS);
            _no(who, abi.encodeCall(AccountKeeper.recover, (nobodys, who, false, block.timestamp, new address[](0), new bytes[](0))), NOT_ALLOWED);
        }
        require(before == keccak256(abi.encode(keeper.accountOf(safe), usd.balanceOf(safe), safe.balance)), "something changed");
    }

    // Catches: one person's keys reaching another person's account.
    function test_accounts_are_apart() public {
        address other = _make(keeper, thief);
        _no(thief, _payCall(thief, 1), NOT_YOURS);
        _no(owner, abi.encodeCall(AccountKeeper.pay, (other, address(usd), owner, 1)), NOT_YOURS);
        _no(thief, _payLater(thief, 1), NOT_YOURS);
        require(other != safe && keeper.heldBy(thief)[0] == other && keeper.heldBy(owner)[0] == safe, "mixed up");
    }

    // Catches: waits with which a thief is faster than the friends, or a chain where Safe isn't there.
    function test_waits_that_protect_nobody_are_refused() public {
        address f = address(keeper.factory());
        (address s, address h) = (keeper.singleton(), keeper.fallbackHandler());
        AccountKeeper.Waits[11] memory bad;
        for (uint256 i; i < 11; ++i) bad[i] = _waits();
        bad[0].agreed = 0;
        bad[1].slow = 1 days; // nobody would need a guardian's word
        bad[8].recovery = 1 days;
        bad[9].slow = 9 days + 1; // no time left to replace the guardians in
        bad[2].notice = 3 days;
        bad[3].silence = 30 days - 1;
        bad[4].overrule = 3 days;
        bad[5].appeal = 0;
        bad[6].appeal = 9 days + 1; // the same
        bad[7].recovery = 14 days;
        bad[10].key = 90 days - 1; // the heir of somebody who pays every day
        for (uint256 i; i < 11; ++i) {
            try new AccountKeeper(f, s, h, bad[i]) {
                revert("taken");
            } catch {}
        }
        try new AccountKeeper(f, address(0xdead), h, _waits()) {
            revert("taken");
        } catch {}
        AccountKeeper.Waits memory long = _waits();
        long.appeal = 9 days;
        new AccountKeeper(f, s, h, long);
    }

    // ── Tokens, and leaving ─────────────────────────────────────────────────

    // Catches: "paid" for a token that said no or isn't there, a token that says nothing being refused, and a token that calls back.
    function test_what_a_token_answers_counts() public {
        OddToken odd = new OddToken();
        bytes memory pay = abi.encodeCall(AccountKeeper.pay, (safe, address(odd), shop, 5));
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(odd), AccountKeeper.Limit(10, 10))));
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0xdead), AccountKeeper.Limit(10, 10))));
        odd.set(abi.encode(false), address(0), "");
        _no(daily, pay, NOT_PAID);
        odd.set(abi.encode(uint256(2)), address(0), "");
        _no(daily, pay, NOT_PAID);
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(0xdead), shop, 5)), NOT_PAID);
        require(keeper.leftToday(safe, address(odd), shop) == 10, "a payment that failed was counted");
        odd.set("", address(keeper), _payCall(thief, 1));
        _yes(daily, pay);
        require(!odd.cameBack() && usd.balanceOf(thief) == 0, "the token paid itself");
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(usd), address(keeper), 5)), NOT_ALLOWED);
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(usd), safe, 5)), NOT_ALLOWED);
        bytes memory itself = abi.encodeCall(AccountKeeper.paySlowly, (safe, safe, shop, 5));
        _yes(owner, itself);
        _later(SLOW);
        _no(owner, itself, NOT_ALLOWED);
        // Paying nothing would call any contract at all, with a limit of nothing.
        _no(daily, abi.encodeCall(AccountKeeper.pay, (safe, address(new OddToken()), shop, 0)), NOT_ALLOWED);
    }

    // Catches: a person who can't leave with everything at the same address, a keeper that keeps a hold on it, or leaving without the wait.
    function test_leaving_hands_over_the_safe_whole() public {
        bytes memory leave = abi.encodeCall(AccountKeeper.leave, (safe, fresh));
        _yes(owner, leave);
        _no(owner, leave, TOO_SOON);
        _later(SLOW);
        _yes(owner, leave);
        (address[] memory modules, ) = ISafeReads(safe).getModulesPaginated(address(1), 5);
        address[] memory owners = ISafeReads(safe).getOwners();
        require(modules.length == 0 && owners.length == 1 && owners[0] == fresh, "still held");
        _no(owner, _payCall(shop, 1), NOT_YOURS);
        kvm.prank(fresh);
        (bool ok, ) = safe.call(
            abi.encodeWithSignature(
                "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
                address(usd), 0, abi.encodeCall(MockERC20.transfer, (shop, 1_000_000)), 0, 0, 0, 0, address(0), address(0),
                abi.encodePacked(uint256(uint160(fresh)), uint256(0), uint8(1))
            )
        );
        require(ok && usd.balanceOf(shop) == 1_000_000, "not all of it is theirs");
    }

    // Catches: a typing mistake in one's own new key losing the account.
    function test_an_owner_moves_to_another_key_of_their_own() public {
        _yes(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, thief)));
        _no(thief, _acceptCall(), NOT_YOURS); // it was only asked for
        _later(SLOW);
        _yes(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, thief)));
        require(_ownerNow() == owner, "nobody accepted");
        _yes(owner, _stopCall());
        _no(thief, _acceptCall(), NOT_YOURS);
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, thief)));
        _later(14 days + 1);
        _no(thief, _acceptCall(), NOT_YOURS); // forgotten for too long
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
        _no(fresh, _takeCall(), NOT_YOURS);
        _no(thief, _acceptCall(), NOT_YOURS);
        _yes(fresh, _acceptCall());
        require(_ownerNow() == fresh && keeper.accountOf(safe).daily == address(0), "not moved, or the old daily key is still in");
        (uint128 perDay, ) = keeper.limitOf(safe, address(usd));
        require(perDay == 1_000 && keeper.accountOf(safe).threshold == 2, "their own settings got lost");
        // A claim that nobody finished is no reason why the next one can't be accepted.
        _yes(shop, _recover(thief));
        _later(17 days);
        _slowly(fresh, abi.encodeCall(AccountKeeper.setOwner, (safe, owner)));
        _yes(owner, _acceptCall());
    }

    // Catches: an owner who is a guardian or the heir as well, because the key was named for both in the same days.
    function test_a_new_key_that_became_a_guardian_or_the_heir_is_refused() public {
        address[] memory with = new address[](3);
        (with[0], with[1], with[2]) = (address(1), address(2), fresh);
        bytes[2] memory also = [
            abi.encodeCall(AccountKeeper.setGuardians, (safe, with, 2, 0)),
            abi.encodeCall(AccountKeeper.setHeir, (safe, fresh, SILENCE))
        ];
        bytes[2] memory notAny = [
            abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3)),
            abi.encodeCall(AccountKeeper.setHeir, (safe, heir, SILENCE))
        ];
        for (uint256 i; i < 2; ++i) {
            _yes(owner, also[i]);
            _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, fresh)));
            _yes(owner, also[i]);
            _no(fresh, _acceptCall(), NOT_ALLOWED);
            _slowly(owner, notAny[i]);
        }
        _yes(fresh, _acceptCall());
    }

    function _limit(uint128 perDay, uint128 perPayee) private view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(perDay, perPayee)));
    }

    /// One call of every kind that belongs to the owner. The ones that wait are only asked for.
    function _ownerCalls() private view returns (bytes[] memory calls) {
        calls = new bytes[](11);
        calls[0] = _payLater(thief, 7);
        calls[1] = _limit(9_999, 9_999);
        calls[2] = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 9_999));
        calls[3] = abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0));
        calls[4] = abi.encodeCall(AccountKeeper.setHeir, (safe, address(0), 0));
        calls[5] = abi.encodeCall(AccountKeeper.setOwner, (safe, thief));
        calls[6] = abi.encodeCall(AccountKeeper.leave, (safe, thief));
        calls[7] = abi.encodeCall(AccountKeeper.setDaily, (safe, address(0xDA11)));
        calls[8] = abi.encodeCall(AccountKeeper.alive, (safe));
        calls[9] = _limit(1, 1);
        calls[10] = _stopCall();
    }
}
