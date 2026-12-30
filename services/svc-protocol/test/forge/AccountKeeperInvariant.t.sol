// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {ISafeReads, KeeperKit, kvm} from "./KeeperKit.sol";

/// What `targetSelectors()` returns to Foundry's invariant runner.
struct KeeperFuzzSelector {
    address addr;
    bytes4[] selectors;
}

/**
 * Everybody at once, in any order: whoever holds the owner's key and the daily key, the friends, the heir and strangers,
 * with hours or months in between. It keeps its own simple book of what was allowed when, and writes down the first act that breaks a rule.
 */
contract KeeperCrowd is KeeperKit {
    struct Payment {
        uint256 at;
        address to;
        uint256 amount;
    }

    string public broken;
    uint256 public fast;
    uint256 public slow;
    uint256 public moved;
    uint256 public inherited;
    uint256 public recovered;

    Payment[] private _paid;
    /// When the slow call with this number was last asked for. Zero: not, or void since.
    uint256[6] private _asked;
    uint256 private _ownerSeen = T0;
    uint256 private _noticeAt;
    uint256 private _namedAt;
    bool private _byFriends;

    function theSafe() external view returns (address) {
        return safe;
    }

    function theKeeper() external view returns (AccountKeeper) {
        return keeper;
    }

    function payments() external view returns (uint256 sum) {
        return usd.balanceOf(shop) + usd.balanceOf(thief) + usd.balanceOf(fresh) + usd.balanceOf(safe);
    }

    // ── Acts ────────────────────────────────────────────────────────────────

    function pay(uint8 who, uint8 to, uint256 amount) external {
        address by = who % 2 == 0 ? _ownerNow() : keeper.accountOf(safe).daily;
        address payee = _payee(to);
        amount = amount % 1_200;
        if (!_as(by, _payCall(payee, amount))) return;
        ++fast;
        if (who % 2 == 0) _ownerWasHere();
        _paid.push(Payment(block.timestamp, payee, amount));
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        (uint128 cap, bool own) = keeper.capOf(safe, address(usd), payee);
        (uint256 day, uint256 one) = (0, 0);
        for (uint256 i = _paid.length; i > 0 && _paid[i - 1].at > block.timestamp - 24 hours; --i) {
            day += _paid[i - 1].amount;
            if (_paid[i - 1].to == payee) one += _paid[i - 1].amount;
        }
        if (day > perDay) _wrong("24 hours hold more than the limit");
        if (one > (own ? cap : perPayee)) _wrong("24 hours hold more than the payee's limit");
    }

    function lower(uint128 perDay, uint128 perPayee) external {
        (uint128 day, uint128 payee) = keeper.limitOf(safe, address(usd));
        (perDay, perPayee) = (perDay % (day + 1), perPayee % (payee + 1));
        if (!_as(_ownerNow(), abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(perDay, perPayee))))) {
            return _wrong("lowering was refused");
        }
        _ownerWasHere();
        (day, payee) = keeper.limitOf(safe, address(usd));
        if (day != perDay || payee != perPayee) _wrong("lowering waited");
    }

    function askSlowly(uint8 which) external {
        uint256 i = which % 6;
        bytes32 before = _state();
        address by = _ownerNow();
        if (!_as(by, _slowCall(i))) return;
        _ownerWasHere();
        if (_state() == before) {
            _asked[i] = block.timestamp;
            return;
        }
        ++slow;
        if (_asked[i] == 0) _wrong("something slow happened that nobody had asked for");
        else if (block.timestamp - _asked[i] < 1 days) _wrong("something slow happened within the day");
        _asked[i] = 0;
        if (i == 5) (_namedAt, _byFriends) = (block.timestamp, false);
    }

    function stop() external {
        if (!_as(_ownerNow(), abi.encodeCall(AccountKeeper.stop, (safe)))) return _wrong("the owner could not stop it");
        _ownerWasHere();
        _nothingWaits();
        _namedAt = 0;
    }

    function setDaily(bool on) external {
        if (_as(_ownerNow(), abi.encodeCall(AccountKeeper.setDaily, (safe, on ? daily : address(0))))) _ownerWasHere();
    }

    function friends2(uint8 leftOut, uint8 to) external {
        address newOwner = to % 2 == 0 ? fresh : thief;
        uint256 deadline = block.timestamp + 1 days;
        (uint256 a, uint256 b) = leftOut % 3 == 0 ? (1, 2) : leftOut % 3 == 1 ? (0, 2) : (0, 1);
        if (!_as(shop, _friendsSay(a, b, newOwner, deadline, keeper.recoverDigest(safe, newOwner, deadline)))) return;
        _nothingWaits();
        (_namedAt, _byFriends) = (block.timestamp, true);
    }

    function friendAlone(uint8 which, uint256 deadline) external {
        uint256 i = which % 3;
        deadline = block.timestamp + (deadline % 7 days);
        if (_as(friends[i], _friendsSay(i, i, thief, deadline, keeper.recoverDigest(safe, thief, deadline)))) _wrong("one friend was enough");
    }

    function take(uint8 who) external {
        address by = who % 3 == 0 ? fresh : who % 3 == 1 ? thief : keeper.accountOf(safe).next;
        address heirBefore = keeper.accountOf(safe).heir;
        if (!_as(by, abi.encodeCall(AccountKeeper.take, (safe)))) return;
        ++recovered;
        if (_namedAt == 0) _wrong("a new owner nobody named");
        else if (_byFriends && block.timestamp - _namedAt < 3 days) _wrong("the friends were faster than the wait");
        if (keeper.accountOf(safe).heir != (_byFriends ? address(0) : heirBefore)) _wrong("the wrong heir after a new owner");
        _namedAt = 0;
        _changed(by);
    }

    function inherit() external {
        address by = keeper.accountOf(safe).heir;
        bool notice = keeper.accountOf(safe).heirFrom == 0;
        if (!_as(by, abi.encodeCall(AccountKeeper.inherit, (safe)))) return;
        if (block.timestamp - _ownerSeen < SILENCE) _wrong("the heir came while the owner was there");
        if (notice) {
            _noticeAt = block.timestamp;
            return;
        }
        ++inherited;
        if (_noticeAt == 0 || block.timestamp - _noticeAt < 30 days) _wrong("the heir gave no notice");
        _changed(by);
    }

    function wait_(uint256 time, uint8 kind) external {
        _later(kind % 4 == 0 ? time % 100 days : kind % 4 == 1 ? time % 4 days : time % 9 hours);
    }

    // ── The book ────────────────────────────────────────────────────────────

    function _payee(uint8 to) private view returns (address) {
        return to % 3 == 0 ? shop : to % 3 == 1 ? thief : fresh;
    }

    function _slowCall(uint256 i) private view returns (bytes memory) {
        if (i == 0) return _payLater(thief, 5_000);
        if (i == 1) return abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(3_000, 2_000)));
        if (i == 2) return abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 2_500));
        if (i == 3) return abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2));
        if (i == 4) return abi.encodeCall(AccountKeeper.setHeir, (safe, heir, SILENCE));
        return abi.encodeCall(AccountKeeper.setOwner, (safe, thief));
    }

    /// Everything a slow call can change.
    function _state() private view returns (bytes32) {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        (uint128 cap, bool own) = keeper.capOf(safe, address(usd), thief);
        return keccak256(abi.encode(a.owner, a.daily, a.guardians, a.heir, a.next, a.nextFrom, perDay, perPayee, cap, own, usd.balanceOf(safe)));
    }

    function _changed(address to) private {
        ++moved;
        if (_ownerNow() != to || keeper.accountOf(safe).daily != address(0)) _wrong("an old key is still in");
        _ownerWasHere();
        _nothingWaits();
    }

    function _ownerWasHere() private {
        (_ownerSeen, _noticeAt) = (block.timestamp, 0);
    }

    function _nothingWaits() private {
        delete _asked;
    }

    function _wrong(string memory what) private {
        if (bytes(broken).length == 0) broken = what;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 150
contract AccountKeeperInvariantTest {
    KeeperCrowd private _crowd;

    function setUp() public {
        _crowd = new KeeperCrowd();
    }

    function targetContracts() public view returns (address[] memory all) {
        all = new address[](1);
        all[0] = address(_crowd);
    }

    function targetSelectors() public view returns (KeeperFuzzSelector[] memory all) {
        bytes4[] memory s = new bytes4[](13);
        (s[0], s[1], s[2]) = (KeeperCrowd.pay.selector, KeeperCrowd.pay.selector, KeeperCrowd.lower.selector);
        (s[3], s[4], s[5]) = (KeeperCrowd.askSlowly.selector, KeeperCrowd.askSlowly.selector, KeeperCrowd.stop.selector);
        (s[6], s[7], s[8]) = (KeeperCrowd.setDaily.selector, KeeperCrowd.friends2.selector, KeeperCrowd.friendAlone.selector);
        (s[9], s[10], s[11]) = (KeeperCrowd.take.selector, KeeperCrowd.inherit.selector, KeeperCrowd.wait_.selector);
        s[12] = KeeperCrowd.wait_.selector;
        all = new KeeperFuzzSelector[](1);
        all[0] = KeeperFuzzSelector(address(_crowd), s);
    }

    // Catches: any order of acts by everybody that beats a limit, a wait, the friends' quorum or the heir's silence; the other tests try one order each.
    function invariant_nobody_gets_past_a_rule() public view {
        require(bytes(_crowd.broken()).length == 0, _crowd.broken());
    }

    // Catches: money that leaves without a payment, and a Safe that somebody else got a hold on.
    function invariant_the_safe_answers_to_the_keeper_alone() public view {
        ISafeReads safe = ISafeReads(_crowd.theSafe());
        address keeper = address(_crowd.theKeeper());
        address[] memory owners = safe.getOwners();
        (address[] memory modules, ) = safe.getModulesPaginated(address(1), 5);
        require(owners.length == 1 && owners[0] == keeper && safe.getThreshold() == 1, "another owner");
        require(modules.length == 1 && modules[0] == keeper, "another module");
        require(safe.nonce() == 1, "a transaction of its own");
        require(_crowd.payments() == 1_000_000, "money went missing");
    }

    // Catches: a run in which nothing happens, so that the rules above hold only because nobody got anywhere.
    function test_the_crowd_gets_somewhere() public {
        _crowd.pay(0, 0, 300);
        _crowd.pay(1, 1, 300);
        _crowd.askSlowly(0);
        _crowd.wait_(1 days, 1);
        _crowd.askSlowly(0);
        _crowd.friends2(0, 0);
        _crowd.wait_(3 days, 1);
        _crowd.take(0);
        _crowd.askSlowly(4);
        _crowd.wait_(1 days, 1);
        _crowd.askSlowly(4);
        for (uint256 i; i < 2; ++i) _crowd.wait_(95 days, 0);
        _crowd.inherit();
        _crowd.wait_(31 days, 0);
        _crowd.inherit();
        require(_crowd.fast() == 2 && _crowd.slow() == 2 && _crowd.recovered() == 1 && _crowd.inherited() == 1, "it didn't");
        require(bytes(_crowd.broken()).length == 0, _crowd.broken());
    }
}
