// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {ISafeReads, KeeperKit, KeeperVm, kvm} from "./KeeperKit.sol";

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
    /// An app with an allowance, and what it may take by this book.
    address private constant APP = address(0xA99);
    Payment[] private _appPaid;
    uint256 private _appDay;
    uint256 private _appMost;
    uint256 private _appLeft;
    uint256 private _appUntil;
    bool private _endsDaily;
    bytes32 private _wasButDaily;
    uint256 public allowed;
    uint256 public stopped;
    /// When the slow call with this number was last asked for. Zero: not, or void since.
    uint256[6] private _asked;
    /// Under which name it waits, and whether a friend agreed to it since.
    bytes32[6] private _names;
    bool[6] private _said;
    uint256 public agreed;
    uint256 private _ownerSeen = T0;
    uint256 private _keySeen = T0;
    uint256 private _noticeAt;
    uint256 private _namedAt;
    bool private _byFriends;
    /// One more than the era in which somebody waited for a cap of the thief's own. That one may be above the limit for everybody, and no other.
    uint256 private _capWaited;
    /// Three days for two friends, fourteen for all three.
    uint256 private _wait;
    /// Since when it has been disputed without a break. Zero: it isn't.
    uint256 private _disputedSince;
    uint256 public disputes;
    /// Everybody's word for one side or the other, given during this dispute. Each one more may prolong it.
    uint256 private _words;
    /// The longest that a dispute lasts after the last such word: nobody takes it. Then the owner stops it, and there is the time to appeal.
    uint256 private constant LONGEST = 28 days + 7 days;

    function theSafe() external view returns (address) {
        return safe;
    }

    function theKeeper() external view returns (AccountKeeper) {
        return keeper;
    }

    function payments() external view returns (uint256 sum) {
        return usd.balanceOf(shop) + usd.balanceOf(thief) + usd.balanceOf(fresh) + usd.balanceOf(safe);
    }

    /// Whatever the act is: while it is disputed nothing leaves and nothing is set, and the dispute ends in a known time.
    modifier watched() {
        bool before = keeper.disputed(safe);
        bytes32 was = _state();
        (_wasButDaily, _endsDaily) = (_stateBut(), false);
        if (!before) _disputedSince = 0;
        _;
        bool now_ = keeper.disputed(safe);
        // Naming a new owner, taking it and stopping are what a dispute is made of. Everything else has to wait.
        // One call that stops everything ends the daily key too, and changes nothing else.
        if (before && now_ && _state() != was && !(_endsDaily && _stateBut() == _wasButDaily)) _wrong("something was set or paid in a dispute");
        if (!now_) _disputedSince = 0;
        else if (_disputedSince == 0) (_disputedSince, disputes) = (block.timestamp, disputes + 1);
        else if (block.timestamp - _disputedSince > _words * LONGEST) _wrong("a dispute without an end");
        if (!now_) _words = 0;
    }

    // ── Acts ────────────────────────────────────────────────────────────────

    function pay(uint8 who, uint8 to, uint256 amount) external watched {
        // The owner, the daily key, and an app with an allowance.
        address by = who % 3 == 0 ? _ownerNow() : who % 3 == 1 ? keeper.accountOf(safe).daily : APP;
        // No daily key: nobody can send anything as the zero address.
        if (by == address(0)) return;
        address payee = _payee(to);
        amount = amount % 1_200;
        bool frozen = keeper.disputed(safe);
        uint256 left = keeper.leftFor(safe, by, address(usd), payee);
        bool went = _as(by, _payCall(payee, amount));
        if (went != (amount != 0 && amount <= left)) _wrong("it paid something else than it said");
        if (!went) return;
        ++fast;
        if (frozen) _wrong("paid in a dispute");
        // An app with an allowance goes on paying for somebody who is gone.
        if (by != APP) _wasHere(by);
        if (by == APP) _tookByApp(payee, amount);
        _paid.push(Payment(block.timestamp, payee, amount));
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        (uint128 cap, bool own) = keeper.capOf(safe, address(usd), payee);
        (uint256 day, uint256 one) = (0, 0);
        for (uint256 i = _paid.length; i > 0 && _paid[i - 1].at > block.timestamp - 24 hours; --i) {
            day += _paid[i - 1].amount;
            if (_paid[i - 1].to == payee) one += _paid[i - 1].amount;
        }
        if (day > perDay) _wrong("24 hours hold more than the limit");
        if (one > cap || (!own && cap != perPayee)) _wrong("24 hours hold more than the payee's limit");
        if (amount > perPayee && !(payee == thief && _capWaited == keeper.accountOf(safe).era + 1)) _wrong("more than the limit, and nobody waited for it");
    }

    function _tookByApp(address payee, uint256 amount) private {
        ++allowed;
        if (block.timestamp >= _appUntil) _wrong("an allowance paid that nobody gave, or after its end");
        if (amount > _appLeft) _wrong("an allowance paid more than its total");
        else _appLeft -= amount;
        _appPaid.push(Payment(block.timestamp, payee, amount));
        uint256 sum;
        for (uint256 i = _appPaid.length; i > 0 && _appPaid[i - 1].at > block.timestamp - 24 hours; --i) sum += _appPaid[i - 1].amount;
        if (amount > _appDay || sum > _appMost) _wrong("24 hours hold more than an allowance");
    }

    function allow(uint128 perDay, uint128 total, uint48 time) external watched {
        AccountKeeper.Terms memory t;
        (t.token, t.perDay, t.total, t.until) = (address(usd), 1 + perDay % 500, 1 + total % 2_000, uint48(block.timestamp + 1 + time % 20 days));
        if (!_as(_ownerNow(), abi.encodeCall(AccountKeeper.allow, (safe, APP, t)))) return;
        _ownerWasHere();
        (_appDay, _appLeft, _appUntil) = (t.perDay, t.total, t.until);
        // One given anew for less leaves what was taken before under the one before.
        if (t.perDay > _appMost || _appPaid.length == 0 || _appPaid[_appPaid.length - 1].at <= block.timestamp - 24 hours) _appMost = t.perDay;
    }

    /// By the owner or the daily key: whatever else goes on, nobody but the owner pays after it.
    function stopAll(bool byOwner) external watched {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        if (!byOwner && a.daily == address(0)) return;
        bool claimed = a.byGuardians && keeper.disputed(safe);
        if (!_as(byOwner ? a.owner : a.daily, abi.encodeCall(AccountKeeper.stopAll, (safe)))) return _wrong("a stop was held up");
        _wasHere(byOwner ? a.owner : a.daily);
        _endsDaily = true;
        ++stopped;
        _nothingWaits();
        _appUntil = 0;
        bool stays = claimed && (a.overrules || !byOwner);
        if (stays != (keeper.accountOf(safe).next != address(0))) _wrong("a stop did something else to the friends' claim");
        if (!stays) _namedAt = 0;
        if (keeper.accountOf(safe).daily != address(0) || keeper.allowancesOf(safe).length != 0) _wrong("somebody still pays");
    }

    function lower(uint128 perDay, uint128 perPayee) external watched {
        (uint128 day, uint128 payee) = keeper.limitOf(safe, address(usd));
        (perDay, perPayee) = (perDay % (day + 1), perPayee % (payee + 1));
        if (!_as(_ownerNow(), abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(perDay, perPayee))))) {
            if (!keeper.disputed(safe)) _wrong("lowering was refused");
            return;
        }
        _ownerWasHere();
        (day, payee) = keeper.limitOf(safe, address(usd));
        if (day != perDay || payee != perPayee) _wrong("lowering waited");
    }

    /// A cap of one's own at or below what counts now.
    function lowerCap(uint8 to, uint128 perDay) external watched {
        address payee = _payee(to);
        (uint128 cap, ) = keeper.capOf(safe, address(usd), payee);
        perDay = perDay % (cap + 1);
        if (!_as(_ownerNow(), abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), payee, perDay)))) {
            if (!keeper.disputed(safe)) _wrong("lowering was refused");
            return;
        }
        _ownerWasHere();
        (uint128 now_, bool own) = keeper.capOf(safe, address(usd), payee);
        if (now_ != perDay || !own) _wrong("lowering waited");
    }

    function askSlowly(uint8 which) external watched {
        uint256 i = which % 6;
        bytes32 before = keccak256(abi.encode(_state(), keeper.accountOf(safe).next, keeper.accountOf(safe).nextFrom));
        address by = _ownerNow();
        kvm.recordLogs();
        bool ok = _as(by, _slowCall(i));
        KeeperVm.Log[] memory logs = kvm.getRecordedLogs();
        if (!ok) return;
        _ownerWasHere();
        if (keccak256(abi.encode(_state(), keeper.accountOf(safe).next, keeper.accountOf(safe).nextFrom)) == before) {
            (_asked[i], _said[i]) = (block.timestamp, false);
            for (uint256 j; j < logs.length; ++j) if (logs[j].topics[0] == AccountKeeper.Asked.selector) _names[i] = logs[j].topics[2];
            return;
        }
        ++slow;
        if (_asked[i] == 0) _wrong("something slow happened that nobody had asked for");
        else if (block.timestamp - _asked[i] < (_said[i] ? DAY : SLOW)) _wrong("something slow happened too soon");
        _asked[i] = 0;
        // In which era somebody waited for this cap: it may be above the limit for everybody.
        if (i == 2) _capWaited = keeper.accountOf(safe).era + 1;
        if (i == 5) (_namedAt, _byFriends) = (block.timestamp, false);
    }

    /// Any friend, to anything that was ever asked for. It changes nothing but how long that one waits.
    function agree(uint8 which, uint8 friend) external watched {
        uint256 i = which % 6;
        if (_names[i] == bytes32(0)) return;
        // Who can't get anything signed agrees to nothing.
        try keeper.agreeDigest(safe, _names[i], _slowCall(i), block.timestamp + DAY) returns (bytes32 digest) {
            if (!_as(shop, _agreeCall(friendKey[friend % 3], digest, _names[i], _slowCall(i), block.timestamp + DAY))) return;
        } catch {
            return;
        }
        if (_asked[i] == 0 || _said[i] || block.timestamp - _asked[i] >= SLOW) _wrong("a friend agreed to what doesn't wait");
        _said[i] = true;
        ++agreed;
    }

    function stop() external watched {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        bool strong = _byFriends && keeper.disputed(safe) && a.next != address(0) && _wait == 14 days;
        if (_as(_ownerNow(), _stopCall()) == strong) return _wrong(strong ? "one key stopped all friends" : "the owner could not stop it");
        if (strong) return;
        _ownerWasHere();
        _nothingWaits();
        _namedAt = 0;
    }

    function setDaily(bool on) external watched {
        if (_as(_ownerNow(), abi.encodeCall(AccountKeeper.setDaily, (safe, on ? daily : address(0))))) _ownerWasHere();
    }

    function friends2(uint8 leftOut, uint8 to) external watched {
        address newOwner = to % 2 == 0 ? fresh : thief;
        uint256 deadline = block.timestamp + 1 days;
        (uint256 a, uint256 b) = leftOut % 3 == 0 ? (1, 2) : leftOut % 3 == 1 ? (0, 2) : (0, 1);
        if (_as(shop, _friendsSay(a, b, newOwner, deadline, keeper.recoverDigest(safe, newOwner, false, deadline)))) _claimedFor(3 days);
    }

    function friends3(uint8 to) external watched {
        if (_as(shop, _recoverAll(to % 2 == 0 ? fresh : thief))) _claimedFor(14 days);
    }

    /// With a friend's word the owner stops whatever there is.
    function stopWithFriend(uint8 which) external watched {
        if (!_as(_ownerNow(), _stopWithFriend(which % 3))) return _wrong("the owner and a friend could not stop it");
        _ownerWasHere();
        _nothingWaits();
        _namedAt = 0;
    }

    function friendAlone(uint8 which, uint256 deadline) external watched {
        uint256 i = which % 3;
        deadline = block.timestamp + (deadline % 7 days);
        if (_as(friends[i], _friendsSay(i, i, thief, deadline, keeper.recoverDigest(safe, thief, false, deadline)))) _wrong("one friend was enough");
    }

    /// Whoever takes it after the friends or the heir begins with the settings of the beginning, and nothing else.
    function take(uint8 who, bool own) external watched {
        address by = who % 3 == 0 ? fresh : who % 3 == 1 ? thief : keeper.accountOf(safe).next;
        AccountKeeper.Account memory was = keeper.accountOf(safe);
        bool byHeir = who % 4 == 3;
        if (byHeir) by = was.heir;
        AccountKeeper.Start memory s = _start();
        s.heir = by == heir ? thief : heir;
        if (!_as(by, own ? _acceptCall() : _takeWith(s))) return;
        if (own) {
            if (_namedAt == 0 || _byFriends) _wrong("a new owner nobody named");
            if (keeper.accountOf(safe).heir != was.heir || keeper.accountOf(safe).threshold != was.threshold) _wrong("own settings got lost");
        } else {
            bool friendsNamed = _namedAt != 0 && _byFriends && by == was.next && was.byGuardians;
            if (friendsNamed) {
                if (block.timestamp - _namedAt < _wait) _wrong("the friends were faster than the wait");
                ++recovered;
            } else {
                if (_noticeAt == 0 || block.timestamp - _noticeAt < 30 days) _wrong("the heir gave no notice");
                ++inherited;
            }
            (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
            (, bool cap) = keeper.capOf(safe, address(usd), thief);
            if (perDay != 1_000 || perPayee != 400 || cap || keeper.accountOf(safe).era != was.era + 1) _wrong("something old still counts");
        }
        _namedAt = 0;
        _appUntil = 0;
        ++moved;
        if (_ownerNow() != by || keeper.accountOf(safe).daily != (own ? address(0) : daily)) _wrong("an old key is still in");
        _ownerWasHere();
        _nothingWaits();
    }

    function here(bool byOwner) external watched {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        if (!byOwner && a.daily == address(0)) return;
        if (!_as(byOwner ? a.owner : a.daily, abi.encodeCall(AccountKeeper.alive, (safe)))) return _wrong("nobody hears that the owner is there");
        _wasHere(byOwner ? a.owner : a.daily);
    }

    function notice() external watched {
        address by = keeper.accountOf(safe).heir;
        if (!_as(by, abi.encodeCall(AccountKeeper.inherit, (safe)))) return;
        if (block.timestamp - _ownerSeen < SILENCE) _wrong("the heir came while the owner was there");
        if (keeper.accountOf(safe).lastSeen != _ownerSeen) _wrong("it counted something else as the owner");
        _noticeAt = block.timestamp;
    }

    function wait_(uint256 time, uint8 kind) external watched {
        kind = kind % 5;
        _later(kind == 0 ? time % 100 days : kind == 1 ? time % 4 days : kind == 2 ? time % 15 days : time % 9 hours);
    }

    // ── The book ────────────────────────────────────────────────────────────

    function _payee(uint8 to) private view returns (address) {
        return to % 3 == 0 ? shop : to % 3 == 1 ? thief : fresh;
    }

    function _slowCall(uint256 i) private view returns (bytes memory) {
        if (i == 0) return _payLater(thief, 5_000);
        if (i == 1) return abi.encodeCall(AccountKeeper.setLimit, (safe, address(usd), AccountKeeper.Limit(3_000, 2_000)));
        if (i == 2) return abi.encodeCall(AccountKeeper.setCap, (safe, address(usd), thief, 2_500));
        if (i == 3) return abi.encodeCall(AccountKeeper.setGuardians, (safe, friends, 2, 3));
        if (i == 4) return abi.encodeCall(AccountKeeper.setHeir, (safe, heir, SILENCE));
        return abi.encodeCall(AccountKeeper.setOwner, (safe, thief));
    }

    /// Everything a slow call can change.
    function _state() private view returns (bytes32) {
        return keccak256(abi.encode(_stateBut(), keeper.accountOf(safe).daily));
    }

    /// The same without the daily key.
    function _stateBut() private view returns (bytes32) {
        AccountKeeper.Account memory a = keeper.accountOf(safe);
        (uint128 perDay, uint128 perPayee) = keeper.limitOf(safe, address(usd));
        (uint128 cap, bool own) = keeper.capOf(safe, address(usd), thief);
        return keccak256(abi.encode(a.owner, a.guardians, a.heir, perDay, perPayee, cap, own, usd.balanceOf(safe)));
    }

    function _claimedFor(uint256 time) private {
        ++_words;
        _nothingWaits();
        (_namedAt, _byFriends, _wait) = (block.timestamp, true, time);
    }

    function _ownerWasHere() private {
        (_ownerSeen, _keySeen, _noticeAt) = (block.timestamp, block.timestamp, 0);
    }

    /// The daily key says it for a year after the owner's own.
    function _wasHere(address by) private {
        if (by == _ownerNow()) _ownerWasHere();
        else if (block.timestamp - _keySeen < YEAR) (_ownerSeen, _noticeAt) = (block.timestamp, 0);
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
        bytes4[] memory s = new bytes4[](21);
        (s[0], s[1], s[2]) = (KeeperCrowd.pay.selector, KeeperCrowd.pay.selector, KeeperCrowd.lower.selector);
        (s[3], s[4], s[5]) = (KeeperCrowd.askSlowly.selector, KeeperCrowd.askSlowly.selector, KeeperCrowd.stop.selector);
        (s[6], s[7], s[8]) = (KeeperCrowd.setDaily.selector, KeeperCrowd.friends2.selector, KeeperCrowd.friendAlone.selector);
        (s[9], s[10], s[11]) = (KeeperCrowd.take.selector, KeeperCrowd.notice.selector, KeeperCrowd.wait_.selector);
        (s[12], s[13], s[14]) = (KeeperCrowd.wait_.selector, KeeperCrowd.friends3.selector, KeeperCrowd.stopWithFriend.selector);
        (s[15], s[16], s[17]) = (KeeperCrowd.lowerCap.selector, KeeperCrowd.allow.selector, KeeperCrowd.stopAll.selector);
        (s[18], s[19], s[20]) = (KeeperCrowd.pay.selector, KeeperCrowd.agree.selector, KeeperCrowd.agree.selector);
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
        _crowd.wait_(7 days, 2);
        _crowd.askSlowly(0);
        _crowd.askSlowly(0);
        _crowd.agree(0, 1);
        _crowd.wait_(1 days, 1);
        _crowd.askSlowly(0);
        _crowd.friends2(0, 0);
        _crowd.wait_(3 days, 1);
        _crowd.take(0, false);
        for (uint256 i; i < 2; ++i) _crowd.wait_(95 days, 0);
        _crowd.notice();
        _crowd.wait_(31 days, 0);
        _crowd.take(3, false);
        _crowd.friends3(0);
        _crowd.stop();
        _crowd.stopWithFriend(1);
        _crowd.wait_(8 days - 1 days, 0);
        _crowd.allow(300, 900, 10 days);
        _crowd.pay(2, 0, 200);
        _crowd.stopAll(true);
        _crowd.pay(2, 0, 50);
        require(_crowd.allowed() == 1 && _crowd.stopped() == 1, "no allowance, or no stop");
        require(_crowd.fast() == 3 && _crowd.slow() == 2 && _crowd.agreed() == 1 && _crowd.recovered() == 1 && _crowd.inherited() == 1, "it didn't");
        require(_crowd.disputes() == 2 && _crowd.moved() == 2, "no disputes");
        require(bytes(_crowd.broken()).length == 0, _crowd.broken());
    }
}
