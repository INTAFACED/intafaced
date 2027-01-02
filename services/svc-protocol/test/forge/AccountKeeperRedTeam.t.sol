// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";
import {ISafeReads, KeeperKit, kvm} from "./KeeperKit.sol";

/// Authorized contract acting as `owner` or `daily` that attempts to reenter `AccountKeeper` when a token or ETH calls back.
contract ReenteringKey {
    AccountKeeper public immutable keeper;
    bytes public callbackData;
    bool public reenterArmed;
    uint256 public callbacksSeen;
    uint256 public callbackSucceeded;
    uint256 public ethReceived;

    constructor(AccountKeeper keeper_) {
        keeper = keeper_;
    }

    function arm(bytes calldata data) external {
        callbackData = data;
        reenterArmed = true;
    }

    function disarm() external {
        reenterArmed = false;
    }

    function exec(bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = address(keeper).call(data);
    }

    function onTokenTransfer() external {
        ++callbacksSeen;
        if (!reenterArmed) return;
        reenterArmed = false;
        (bool ok, ) = address(keeper).call(callbackData);
        if (ok) ++callbackSucceeded;
    }

    receive() external payable {
        ethReceived += msg.value;
        ++callbacksSeen;
        if (!reenterArmed) return;
        reenterArmed = false;
        (bool ok, ) = address(keeper).call(callbackData);
        if (ok) ++callbackSucceeded;
    }
}

/// Standalone ERC-20 token that invokes a hook on a configured contract during `transfer` (simulating ERC-777 / callback tokens).
contract CallbackToken {
    mapping(address => uint256) public balanceOf;
    ReenteringKey public hook;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function setHook(ReenteringKey hook_) external {
        hook = hook_;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        unchecked {
            balanceOf[msg.sender] -= amount;
            balanceOf[to] += amount;
        }
        if (address(hook) != address(0)) hook.onTokenTransfer();
        return true;
    }
}

/// Contract guardian whose `isValidSignature` always reverts (simulating a bricked/hostile contract wallet).
contract RevertingGuardian {
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        revert("bricked");
    }
}

/// Contract guardian attempting a state write (blocked by staticcall in SignatureChecker).
contract MutatingGuardian {
    uint256 public touched;

    function isValidSignature(bytes32, bytes calldata) external returns (bytes4) {
        ++touched;
        return this.isValidSignature.selector;
    }
}

/// Contract heir that can call `inherit()` and whose fallback/receive always reverts.
contract RevertingContractHeir {
    function tryInherit(AccountKeeper keeper, address safe) external returns (bool, bytes4) {
        return _try(keeper, abi.encodeCall(AccountKeeper.inherit, (safe)));
    }

    function tryTake(AccountKeeper keeper, address safe) external returns (bool, bytes4) {
        AccountKeeper.Start memory nothing;
        return _try(keeper, abi.encodeCall(AccountKeeper.take, (safe, nothing)));
    }

    function _try(AccountKeeper keeper, bytes memory call) private returns (bool ok, bytes4 err) {
        (ok, ) = address(keeper).call(call);
        if (!ok) {
            assembly {
                returndatacopy(0, 0, 4)
                err := mload(0)
            }
        }
    }

    receive() external payable {
        revert("no eth");
    }

    fallback() external payable {
        revert("no callbacks");
    }
}

/**
 * The attacks of 30 December 2026 by somebody who hadn't built it. Each one is played move by move as they wrote it, up to the point where the contract
 * now holds. How a dispute ends, and who wins it, is in AccountKeeperDispute.t.sol and AccountKeeperEveryMove.t.sol.
 */
contract AccountKeeperRedTeamTest is KeeperKit {
    bytes4 private immutable NOT_YOURS = AccountKeeper.NotYours.selector;
    bytes4 private immutable NOT_ALLOWED = AccountKeeper.NotAllowed.selector;
    bytes4 private immutable TOO_SOON = AccountKeeper.TooSoon.selector;
    bytes4 private immutable OVER = AccountKeeper.OverLimit.selector;
    bytes4 private immutable DISPUTED = AccountKeeper.Disputed.selector;

    // =========================================================================
    // Q1: Daily limit across both keys, 3-hour piece borders, and callback tokens
    // =========================================================================

    function test_Q1_sliding_window_both_keys_over_3h_border_and_owner_swap() public {
        // Align to the very last second of a 3-hour piece (most favourable point for an attacker).
        uint256 piece = block.timestamp / 3 hours;
        uint256 lastSecondOfPiece = (piece + 1) * 3 hours - 1;
        kvm.warp(lastSecondOfPiece);

        // Both keys spend together to hit perDay = 1,000 (400 + 400 + 200).
        _yes(owner, _payCall(shop, 400));
        _yes(daily, _payCall(thief, 400));
        _yes(owner, _payCall(fresh, 200));
        _no(owner, _payCall(address(0xBEEF), 1), OVER);
        _no(daily, _payCall(address(0xBEEF), 1), OVER);

        // Even exactly 24 hours later (still in piece + 8, so 9 pieces [piece..piece+8] still cover piece),
        // neither key can spend 1 more unit.
        kvm.warp(lastSecondOfPiece + 24 hours);
        require(keeper.leftToday(safe, address(usd), address(0xBEEF)) == 0, "Q1: 24h boundary leaked");
        _no(owner, _payCall(address(0xBEEF), 1), OVER);
        _no(daily, _payCall(address(0xBEEF), 1), OVER);

        // Control: 1 second later (24h + 1s elapsed, entering piece + 9), piece drops out cleanly.
        kvm.warp(lastSecondOfPiece + 24 hours + 1);
        require(keeper.leftToday(safe, address(usd), shop) == 400, "Q1 control: bucket never rolled over");
        _yes(daily, _payCall(shop, 400));

        // Changing owner via setOwner + take does NOT reset _spent inside the 24h window.
        bytes memory handOver = abi.encodeCall(AccountKeeper.setOwner, (safe, fresh));
        _yes(owner, handOver); // ask at t_0
        kvm.warp(lastSecondOfPiece + 8 days + 1); // 7 days after the control payment -> completely fresh 9-piece window, and the wait for setOwner
        _yes(owner, _payCall(shop, 400));
        _yes(daily, _payCall(thief, 400));
        _yes(owner, _payCall(address(0xCAFE), 200));
        require(keeper.leftToday(safe, address(usd), address(0xBEEF)) == 0, "spent full 1,000");
        _yes(owner, handOver); // execute setOwner (sets next = fresh, nextFrom = now)
        _yes(fresh, _acceptCall());
        require(_ownerNow() == fresh, "fresh should be owner");
        require(keeper.leftToday(safe, address(usd), address(0xBEEF)) == 0, "Q1: owner swap reset _spent");
        _no(fresh, _payCall(address(0xBEEF), 1), OVER);

        // Verify start-of-piece boundary holds for a full 27h - 1s.
        uint256 nextPieceStart = ((block.timestamp / 3 hours) + 1) * 3 hours;
        kvm.warp(nextPieceStart + 27 hours);
        _yes(fresh, _payCall(shop, 400));
        _yes(fresh, _payCall(thief, 400));
        _yes(fresh, _payCall(address(0xCAFE), 200));
        kvm.warp(nextPieceStart + 27 hours + 27 hours - 1);
        _no(fresh, _payCall(address(0xBEEF), 1), OVER);
        kvm.warp(nextPieceStart + 27 hours + 27 hours);
        _yes(fresh, _payCall(address(0xBEEF), 1));
    }

    function testFuzz_Q1_both_keys_across_3h_borders_never_exceed_perDay(
        uint256 offset,
        uint256 gap1,
        uint256 gap2,
        uint16 p1,
        uint16 p2,
        uint16 p3
    ) public {
        kvm.warp(T0 + (offset % 12 hours));
        uint256 tStart = block.timestamp;
        uint256 a1 = (uint256(p1) % 400) + 1;
        uint256 a2 = (uint256(p2) % 400) + 1;
        uint256 a3 = (uint256(p3) % 400) + 1;

        uint256 total;
        if (_as(owner, _payCall(shop, a1))) total += a1;
        _later(gap1 % 12 hours);
        if (_as(daily, _payCall(thief, a2))) total += a2;
        _later(gap2 % (24 hours - (block.timestamp - tStart)));
        if (_as(owner, _payCall(fresh, a3))) total += a3;
        // Total paid within <= 24 hours across both keys can never exceed perDay (1,000).
        require(block.timestamp - tStart <= 24 hours, "window > 24h");
        require(total <= 1_000, "Q1 fuzz: > perDay left within 24h");
    }

    function test_Q1_callback_token_reentry_by_authorized_daily_and_owner_keys() public {
        CallbackToken cb = new CallbackToken();
        cb.mint(safe, 1_000_000);
        // Set limit: 1,000/day, 400/payee for cb, and 2 ether/day for ETH.
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(cb), AccountKeeper.Limit(1_000, 400))));
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(0), AccountKeeper.Limit(2 ether, 2 ether))));

        // Install an authorized contract as `daily` key.
        ReenteringKey dailyBot = new ReenteringKey(keeper);
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, address(dailyBot))));
        cb.setHook(dailyBot);

        // Control: non-reentrant pay of 400 to shop succeeds; 401 fails.
        (bool ok0, ) = dailyBot.exec(abi.encodeCall(AccountKeeper.pay, (safe, address(cb), shop, 400)));
        require(ok0 && cb.balanceOf(shop) == 400, "Q1 control: normal cb pay failed");

        // Attack 1: reenter to pay the SAME payee (shop) another 1 while paying thief 400 -> must fail OverLimit.
        dailyBot.arm(abi.encodeCall(AccountKeeper.pay, (safe, address(cb), shop, 1)));
        (bool ok1, ) = dailyBot.exec(abi.encodeCall(AccountKeeper.pay, (safe, address(cb), thief, 400)));
        require(ok1, "outer pay should succeed");
        require(dailyBot.callbacksSeen() == 2 && dailyBot.callbackSucceeded() == 0, "Q1: payee cap bypassed via callback");
        require(cb.balanceOf(shop) == 400 && cb.balanceOf(thief) == 400, "wrong balances after attack 1");

        // Attack 2: 200 left in perDay. Pay 200 to fresh and reenter for 1 to 0xBEEF -> must fail OverLimit!
        dailyBot.arm(abi.encodeCall(AccountKeeper.pay, (safe, address(cb), address(0xBEEF), 1)));
        (bool ok2, ) = dailyBot.exec(abi.encodeCall(AccountKeeper.pay, (safe, address(cb), fresh, 200)));
        require(ok2 && dailyBot.callbackSucceeded() == 0, "Q1: perDay bypassed via callback");
        require(cb.balanceOf(safe) == 1_000_000 - 1_000, "Q1: more than perDay left via callback token");

        // Attack 3: contract OWNER receiving native ETH tries to reenter `pay()` past ETH daily limit (2 ether).
        ReenteringKey ownerBot = new ReenteringKey(keeper);
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, address(ownerBot))));
        (bool took, ) = ownerBot.exec(_acceptCall());
        require(took && _ownerNow() == address(ownerBot), "ownerBot take failed");
        ownerBot.arm(abi.encodeCall(AccountKeeper.pay, (safe, address(0), address(ownerBot), 1 ether)));
        (bool ethOk, ) = ownerBot.exec(abi.encodeCall(AccountKeeper.pay, (safe, address(0), address(ownerBot), 2 ether)));
        require(ethOk, "outer 2 ether pay failed");
        require(ownerBot.ethReceived() == 2 ether && safe.balance == 98 ether, "Q1: ETH callback exceeded perDay");
    }

    // =========================================================================
    // Q2: Slow call replay, reentrancy, old-round invalidation, and lowered-limit resurrection
    // =========================================================================

    function test_Q2_slow_call_cannot_run_twice_or_across_rounds() public {
        CallbackToken cb = new CallbackToken();
        cb.mint(safe, 1_000_000);
        ReenteringKey ownerBot = new ReenteringKey(keeper);
        _slowly(owner, abi.encodeCall(AccountKeeper.setOwner, (safe, address(ownerBot))));
        (bool took, ) = ownerBot.exec(_acceptCall());
        require(took, "ownerBot take failed");
        cb.setHook(ownerBot);

        bytes memory slowPay = abi.encodeCall(AccountKeeper.paySlowly, (safe, address(cb), shop, 400_000));
        // Queue in current round (round 1).
        (bool askOk, ) = ownerBot.exec(slowPay);
        require(askOk, "queue failed");
        _later(SLOW);

        // Attempt reentrant double-execution during callback!
        ownerBot.arm(slowPay);
        (bool execOk, ) = ownerBot.exec(slowPay);
        require(execOk, "slowPay failed");
        // Strictly paid ONCE, not twice!
        require(cb.balanceOf(shop) == 400_000, "Q2: paySlowly ran twice via callback");
        // Subtle observation: the reentrant call did NOT revert; it succeeded and re-queued readyAt[id] for a week.
        require(ownerBot.callbackSucceeded() == 1, "reentrant call re-asked silently");
        // Immediately calling again reverts TooSoon (proving it is queued, not executable now).
        (bool immediateOk, bytes memory ret) = ownerBot.exec(slowPay);
        require(!immediateOk && bytes4(ret) == TOO_SOON, "Q2: re-queued call ran before wait");

        // Old-round invalidation across recover() -> lapse (17 days + 1s, owner never changed):
        uint64 roundBefore = keeper.accountOf(safe).round;
        bytes memory oldRoundPay = abi.encodeCall(AccountKeeper.paySlowly, (safe, address(cb), thief, 100_000));
        (bool q2, ) = ownerBot.exec(oldRoundPay);
        require(q2, "queue oldRoundPay");
        _yes(shop, _recover(fresh)); // bumps round -> roundBefore + 1
        require(keeper.accountOf(safe).round == roundBefore + 1, "round did not bump");
        // Wait for recovery to lapse (3d + 14d + 1s). Even if someone queued right before recover, round changed!
        _later(17 days + 1);
        require(!keeper.disputed(safe), "recovery should have lapsed");
        (bool replayOk, ) = ownerBot.exec(oldRoundPay);
        require(replayOk && cb.balanceOf(thief) == 0, "Q2: old-round slow call ran in new round after lapse");

        // Control: waiting a week in the NEW round executes cleanly.
        _later(SLOW);
        (bool ctrlOk, ) = ownerBot.exec(oldRoundPay);
        require(ctrlOk && cb.balanceOf(thief) == 100_000, "Q2 control: new-round slow call failed");
    }

    function test_Q2_a_raise_voided_by_lowering_stays_dead_when_the_old_limit_is_restored() public {
        bytes memory raiseLimit = abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(5_000, 400)));
        _yes(owner, raiseLimit);
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(0, 0))));
        bytes memory restoreLimit = abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(1_000, 400)));
        _slowly(owner, restoreLimit);
        (uint128 restoredDay, ) = keeper.limitOf(safe, address(usd));
        require(restoredDay == 1_000, "restore failed");
        _yes(owner, raiseLimit); // it only asks again
        (uint128 stillDay, ) = keeper.limitOf(safe, address(usd));
        require(stillDay == 1_000, "the voided raise came back");

        bytes memory raiseCap = abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 4_000));
        _yes(owner, raiseCap);
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 0)));
        _slowly(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 400)));
        _yes(owner, raiseCap); // it only asks again
        (uint128 stillCap, ) = keeper.capOf(safe, address(usd), shop);
        require(stillCap == 400, "the voided cap came back");

        // Control: asked for on top of what counts now, each has its own whole wait.
        _later(SLOW);
        _yes(owner, raiseCap);
        (stillCap, ) = keeper.capOf(safe, address(usd), shop);
        require(stillCap == 4_000, "a raise never counts");
    }

    // =========================================================================
    // Q3: Stolen owner key vs guardians move-by-move + guardian asleep 24h
    // =========================================================================

    function test_Q3_CONTROL_inactive_lost_key_guardians_recover_100pct() public {
        _yes(shop, _recover(fresh));
        _later(3 days);
        _yes(fresh, _takeCall());
        require(_ownerNow() == fresh && usd.balanceOf(safe) == 1_000_000, "Q3 control: recovery failed");
    }

    function test_Q3_a_thief_with_the_owner_key_gets_nothing_from_the_claim_on_and_loses_the_account() public {
        safe = _make(keeper, owner);
        usd.mint(safe, 10_000);
        (address t1, address t2, address t3) = (address(0xA111), address(0xA222), address(0xA333));
        // Before anybody notices the thief has the day's limit, as ever.
        _yes(owner, _payCall(t1, 400));
        _yes(owner, _payCall(t2, 400));
        _yes(owner, _payCall(t3, 200));
        _later(27 hours);

        _yes(shop, _recover(fresh));
        bytes memory exitAll = abi.encodeCall(AccountKeeper.leave, (safe, thief));
        for (uint256 i; i < 3; ++i) {
            _no(owner, _payCall(t1, 1), DISPUTED);
            _no(daily, _payCall(t1, 1), DISPUTED);
            _no(owner, exitAll, DISPUTED);
            _later(23 hours);
        }
        // The one free stop. The account stays frozen, so nothing the thief asks for even begins to wait.
        _yes(owner, _stopCall());
        _no(owner, exitAll, DISPUTED);
        _no(owner, _payCall(t1, 1), DISPUTED);
        // A second stop, and a hundred more, prolong nothing and void no signature that is being collected.
        bytes memory everybody = _allSay(fresh, block.timestamp + 6 days + 1);
        for (uint256 i; i < 100; ++i) _yes(owner, _stopCall());
        _later(6 days);
        _yes(shop, everybody);
        _no(owner, _stopCall(), DISPUTED);
        _later(14 days);
        _no(owner, _payCall(t1, 1), DISPUTED);
        _yes(fresh, _takeCall());
        require(_ownerNow() == fresh && usd.balanceOf(safe) == 9_000, "more than one day's limit was gone");
        _no(owner, exitAll, NOT_YOURS);
    }

    function test_Q3_friends_may_sleep_for_days_after_the_first_claim_and_no_daily_key_blocks_it() public {
        bytes memory stealAll = abi.encodeCall(AccountKeeper.leave, (safe, thief));
        _yes(owner, stealAll);
        _later(SLOW - 1 hours);
        _yes(shop, _recover(fresh));
        _yes(owner, _stopCall());
        // Everybody sleeps through the whole time to appeal, and the thief asks the second it is over.
        _later(7 days);
        _yes(owner, stealAll);
        _later(SLOW - 1 hours);
        _yes(shop, _recoverAll(fresh));
        _later(1 hours);
        _no(owner, stealAll, DISPUTED);
        _later(14 days);
        _yes(fresh, _takeCall());
        require(_ownerNow() == fresh && usd.balanceOf(safe) == 1_000_000, "the thief was faster");

        // The thief names the new key as the daily one before the friends' signatures are in.
        safe = _make(keeper, owner);
        bytes memory signedRecover = _recover(fresh);
        _yes(owner, abi.encodeCall(AccountKeeper.setDaily, (safe, fresh)));
        _yes(shop, signedRecover);
        _no(fresh, _payCall(thief, 1), DISPUTED);
        _later(3 days);
        _yes(fresh, _takeCall());
        require(_ownerNow() == fresh && keeper.accountOf(safe).daily == address(0), "blocked by a daily key");
    }

    // =========================================================================
    // Q4: Post-recovery thief settings & thief retaking account via planted guardians
    // =========================================================================

    function test_Q4_no_limit_cap_heir_or_daily_key_of_the_thief_survives() public {
        _slowly(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, thief, 90 days)));
        _yes(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(0, 0))));
        _yes(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), shop, 0)));
        _yes(shop, _recover(fresh));
        _later(3 days);
        AccountKeeper.Start memory mine = _start();
        mine.heir = address(0);
        _yes(fresh, _takeWith(mine));
        require(keeper.accountOf(safe).heir == address(0) && keeper.accountOf(safe).daily == daily, "not what the new owner said");
        // The new owner's own limits count in the same step, and the shop's cap is gone.
        _yes(fresh, _payCall(address(0xB0B), 400));
        _yes(fresh, _payCall(shop, 400));

        // Raised limits and a hidden cap for the thief don't come along either.
        safe = _make(keeper, owner);
        usd.mint(safe, 100_000);
        _slowly(owner, abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(100_000, 1_000))));
        _slowly(owner, abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 100_000)));
        _yes(shop, _recover(fresh));
        _later(3 days);
        mine.daily = address(0xDA12);
        _yes(fresh, _takeWith(mine));
        (uint128 cap, bool set) = keeper.capOf(safe, address(usd), thief);
        require(cap == 400 && !set, "a hidden cap survived");
        _no(address(0xDA12), _payCall(thief, 401), OVER);
        // Control
        _yes(address(0xDA12), _payCall(thief, 400));
    }

    function test_Q4_guardians_the_thief_planted_are_gone_with_the_old_key() public {
        (uint256 k1, uint256 k2) = (_key(), _key());
        (address g1, address g2) = (kvm.addr(k1), kvm.addr(k2));
        address[] memory mixed = _sorted4(friends[0], friends[1], g1, g2);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, mixed, 2, 0)));
        _yes(shop, _recover(fresh));
        _later(3 days);
        // Signed while they still counted, for whatever claim comes next.
        bytes memory early = _twoSignRecover(safe, g1, k1, g2, k2, thief);
        _yes(fresh, _takeWith(_start()));
        _no(thief, early, NOT_ALLOWED);
        _no(thief, _twoSignRecover(safe, g1, k1, g2, k2, thief), NOT_ALLOWED);
        require(keeper.accountOf(safe).guardians.length == 3, "not the new owner's guardians");
        // Control: the guardians the new owner named do count, and nothing keeps the new owner from changing them.
        _slowly(fresh, abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0)));
        _no(shop, _recover(thief), NOT_ALLOWED);

        // A guardian who becomes the owner is no guardian any more, and can't be named as one.
        safe = _make(keeper, owner);
        _yes(shop, _recover(friends[0]));
        _later(3 days);
        _no(friends[0], _takeWith(_start()), NOT_ALLOWED);
        _yes(friends[0], _takeCall());
        require(_ownerNow() == friends[0] && keeper.accountOf(safe).guardians.length == 0, "an owner who is their own guardian");
    }

    // =========================================================================
    // Q5: Heir, guardians, and contract wallets — early entry or permanent block
    // =========================================================================

    function test_Q5_heir_and_contract_heir_cannot_enter_early_or_block_anyone() public {
        RevertingContractHeir badHeir = new RevertingContractHeir();
        _slowly(owner, abi.encodeCall(AccountKeeper.setHeir, (safe, address(badHeir), SILENCE)));

        // Cannot enter 1s before SILENCE:
        _later(uint256(SILENCE) - 1);
        (bool early1, bytes4 err1) = badHeir.tryInherit(keeper, safe);
        require(!early1 && err1 == TOO_SOON, "Q5: heir entered before silence");

        // Gives notice at SILENCE -> cannot enter 1s before heirNotice:
        _later(1);
        (bool noticeOk, ) = badHeir.tryInherit(keeper, safe);
        require(noticeOk && keeper.accountOf(safe).heirFrom == block.timestamp + 30 days, "notice failed");
        _later(30 days - 1);
        (bool early2, bytes4 err2) = badHeir.tryTake(keeper, safe);
        require(!early2 && err2 == TOO_SOON, "Q5: heir entered before notice ended");

        // Contract heir with reverting fallback CANNOT block daily, owner, or guardians:
        _yes(daily, _payCall(shop, 100));
        _yes(owner, _payCall(shop, 100)); // resets heirFrom to 0!
        require(keeper.accountOf(safe).heirFrom == 0, "owner act did not cancel contract heir notice");

        // Control: after SILENCE + 30 days of real silence, contract heir inherits cleanly.
        _later(SILENCE);
        (bool n2, ) = badHeir.tryInherit(keeper, safe);
        require(n2, "second notice failed");
        _later(30 days);
        (bool done, ) = badHeir.tryTake(keeper, safe);
        require(done && _ownerNow() == address(badHeir), "Q5 control: contract heir could not inherit");
    }

    function test_Q5_a_broken_contract_among_the_guardians_blocks_nobody() public {
        RevertingGuardian bricked = new RevertingGuardian();
        MutatingGuardian mutator = new MutatingGuardian();

        // Install [bricked, friends[1], friends[2]] with threshold 2.
        address[] memory g1 = _sorted3(address(bricked), friends[1], friends[2]);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, g1, 2, 0)));

        // Bricked guardian included -> reverts NotAllowed (control).
        uint256 dl = block.timestamp + 1 days;
        bytes32 digest = keeper.recoverDigest(safe, fresh, false, dl);
        (address[] memory badPair, bytes[] memory badSigs) = _pair(address(bricked), bytes(""), friends[1], _signed(friendKey[1], digest));
        _no(shop, abi.encodeCall(AccountKeeper.recover, (safe, fresh, false, dl, badPair, badSigs)), NOT_ALLOWED);

        // Bricked guardian OMITTED -> remaining 2 guardians recover cleanly (cannot block!).
        _yes(shop, _friendsSay(1, 2, fresh, dl, keeper.recoverDigest(safe, fresh, false, dl)));
        _yes(owner, _stopCall());
        _later(7 days);

        // Mutating contract guardian fails staticcall in SignatureChecker cleanly (cannot mutate or reenter).
        address[] memory g2 = _sorted3(address(mutator), friends[1], friends[2]);
        _slowly(owner, abi.encodeCall(AccountKeeper.setGuardians, (safe, g2, 2, 0)));
        dl = block.timestamp + 1 days;
        digest = keeper.recoverDigest(safe, fresh, false, dl);
        (address[] memory mutPair, bytes[] memory mutSigs) = _pair(address(mutator), bytes(""), friends[1], _signed(friendKey[1], digest));
        _no(shop, abi.encodeCall(AccountKeeper.recover, (safe, fresh, false, dl, mutPair, mutSigs)), NOT_ALLOWED);
        require(mutator.touched() == 0, "staticcall allowed mutation");
    }

    function test_Q5_two_bad_guardians_hold_the_owner_up_once_and_are_replaced() public {
        bytes memory takeEth = abi.encodeCall(AccountKeeper.paySlowly, (safe, address(0), fresh, 100 ether));
        bytes memory removeAll = abi.encodeCall(AccountKeeper.setGuardians, (safe, new address[](0), 0, 0));
        _yes(owner, takeEth);
        _yes(owner, removeAll);
        _later(23 hours);
        _yes(shop, _recover(thief));
        _no(owner, takeEth, DISPUTED);
        // They can't start again, or name another one, while the first claim runs.
        _no(shop, _recover(shop), TOO_SOON);
        _yes(owner, _stopCall());
        _no(owner, takeEth, DISPUTED);
        _later(7 days);
        _yes(owner, takeEth);
        _yes(owner, removeAll);
        _no(shop, _recover(thief), TOO_SOON);
        _later(SLOW);
        _no(shop, _recover(thief), TOO_SOON);
        _yes(owner, takeEth);
        _yes(owner, removeAll);
        require(fresh.balance == 100 ether && keeper.accountOf(safe).threshold == 0, "held up for ever");
        _later(400 days);
        _no(shop, _recover(thief), NOT_ALLOWED);
    }

    function test_Q5_guardians_who_never_take_it_keep_the_heir_out_for_seventeen_days_at_most() public {
        bytes memory inheritCall = abi.encodeCall(AccountKeeper.inherit, (safe));
        _later(SILENCE);
        _yes(heir, inheritCall);
        _later(30 days);
        _yes(shop, _recover(shop));
        for (uint256 i; i < 17; ++i) {
            _no(heir, _takeCall(), DISPUTED);
            _no(shop, _recover(shop), TOO_SOON);
            _later(1 days);
        }
        _no(shop, _recover(shop), TOO_SOON);
        _yes(heir, _takeCall());
        require(_ownerNow() == heir, "the heir is still outside");
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    function _twoSignRecover(address s, address a, uint256 aKey, address b, uint256 bKey, address newOwner)
        private
        view
        returns (bytes memory)
    {
        uint256 deadline = block.timestamp + 1 days;
        bytes32 digest = keeper.recoverDigest(s, newOwner, false, deadline);
        (address[] memory signers, bytes[] memory sigs) = _pair(a, _signed(aKey, digest), b, _signed(bKey, digest));
        return abi.encodeCall(AccountKeeper.recover, (s, newOwner, false, deadline, signers, sigs));
    }

    function _pair(address a, bytes memory sa, address b, bytes memory sb) private pure returns (address[] memory addrs, bytes[] memory sigs) {
        (addrs, sigs) = (new address[](2), new bytes[](2));
        if (a < b) {
            (addrs[0], addrs[1], sigs[0], sigs[1]) = (a, b, sa, sb);
        } else {
            (addrs[0], addrs[1], sigs[0], sigs[1]) = (b, a, sb, sa);
        }
    }

    function _sorted3(address a, address b, address c) private pure returns (address[] memory out) {
        out = new address[](3);
        (out[0], out[1], out[2]) = (a, b, c);
        for (uint256 i; i < 3; ++i) {
            for (uint256 j = i + 1; j < 3; ++j) {
                if (out[j] < out[i]) (out[i], out[j]) = (out[j], out[i]);
            }
        }
    }

    function _sorted4(address a, address b, address c, address d) private pure returns (address[] memory out) {
        out = new address[](4);
        (out[0], out[1], out[2], out[3]) = (a, b, c, d);
        for (uint256 i; i < 4; ++i) {
            for (uint256 j = i + 1; j < 4; ++j) {
                if (out[j] < out[i]) (out[i], out[j]) = (out[j], out[i]);
            }
        }
    }
}
