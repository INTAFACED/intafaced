// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {KeeperKit, kvm} from "./KeeperKit.sol";

interface SearchVm {
    function store(address at, bytes32 slot, bytes32 value) external;
    function load(address at, bytes32 slot) external view returns (bytes32);
    function pauseGasMetering() external;
    function envOr(string calldata name, uint256 otherwise) external view returns (uint256);
}

SearchVm constant svm = SearchVm(address(kvm));

/// A guardian whose signature is what they signed, so the search is about who signs what and not about curves. TEST code only.
contract SignsPlainly {
    function isValidSignature(bytes32 digest, bytes calldata signature) external pure returns (bytes4) {
        return signature.length == 32 && bytes32(signature) == digest ? this.isValidSignature.selector : bytes4(0);
    }
}

/**
 * Who has the account in the end, proven by trying everything on the contract itself. No random play: every order of every move that can be made, at every
 * step of a day, until each game is over. Times are kept as distances from now, so there are finitely many positions and no depth to stop at.
 * KEEPER_SEARCH_GUARDIANS and KEEPER_SEARCH_STEP_HOURS make it search more guardians and shorter steps than CI has the time for.
 *
 * Two sides play. One keeps to a rule that an ordinary person can follow, and may do each thing on any day the rule allows. The other knows everything,
 * moves first and last on every day, and does whatever it likes with the keys and the guardians it has. A guardian on that side signs anything, for both.
 * One who is fooled signs one thing for it, and is on the right side again.
 *
 *   1  as many as overrule the key win against whoever holds it: a thief, a thief with a copy, or an owner
 *   2  whoever holds the key alone and looks in time wins against fewer than that
 *   3  a quorum wins when nobody uses the key
 *   4  a copied key without enough guardians: neither side gets anything, for as long as both look
 *
 * "In time" is before anything can be done that the other side asked for: within `slowWait`, and within `agreedWait` where one guardian is on that side or
 * is fooled, because that one agrees to it.
 */
contract AccountKeeperEveryMoveTest is KeeperKit {
    /// Where the game stands. Everything is a number of steps from now, and what is over is zero.
    struct At {
        uint256 claim; // 0 none, 1 a quorum's, 2 one that overrules
        bool ours; // whom it names
        uint256 next;
        uint256 frozen;
        uint256 rest;
        uint256 asked; // the other side's slow call: 0 none, else the steps until it is void
        uint256 mine; // the same of the side with the rule
        uint256 look; // steps since the key of the side with the rule was used, or since it is free again after a stop
        uint256 fools; // friends who can still be fooled
        bool begun; // the side with the rule has claimed it once
        bool agreed; // a guardian agreed to what the other side asked for
        uint256 age; // steps since the start, or since then
    }

    struct Rules {
        uint256 many;
        uint256 threshold;
        uint256 overrule;
        uint256 theirs; // guardians of the other side
        bool theirKey;
        bool ourKey;
        bool claims; // our side wants it for a new key; otherwise it wants to keep the one it has
        uint256 fools;
        uint256 lookEvery;
        bool endless; // the other side has the key too, and the game may go on for ever
        bool late; // they claim it again only after the freeze, though within a slow wait
    }

    uint256 private constant ROUND = 1_000;
    /// How long a step is. A day, and every wait of the contract is some of them. KEEPER_SEARCH_STEP_HOURS makes it finer.
    uint256 private _step = svm.envOr("KEEPER_SEARCH_STEP_HOURS", uint256(24)) * 1 hours;
    uint256 private _open = 14 days / _step;
    address private _ourNew = address(0xA11CE);
    address private _theirNew = address(0xBAD);
    address private _ourOther = address(0xA11CE2);
    address private _theirOther = address(0xBAD2);

    Rules private _r;
    address[] private _all;
    bytes32 private _base;
    uint256[] private _today;
    uint256[] private _tomorrow;
    mapping(address game => mapping(uint256 at => bool)) private _seen;
    uint256 private _slow;
    /// The soonest that anything the other side asks for can be done.
    uint256 private _soonest;
    uint256 private _recovery;
    /// What the search found: positions, calls, and the longest any game took.
    uint256 internal positions;
    uint256 internal calls;
    uint256 internal games;
    uint256[4] internal longestWith;

    // ── Playing ─────────────────────────────────────────────────────────────

    function _setUp(AccountKeeper.Waits memory w, Rules memory r) private {
        if (address(keeper.factory()) != address(0) && (w.slow != keeper.slowWait() || w.recovery != keeper.recoveryWait())) {
            keeper = new AccountKeeper(address(keeper.factory()), keeper.singleton(), keeper.fallbackHandler(), w);
        }
        (_slow, _recovery) = (w.slow / _step, w.recovery / _step);
        _soonest = r.theirs + r.fools == 0 ? _slow : w.agreed / _step;
        _r = r;
        delete _all;
        for (uint256 i; i < r.many; ++i) {
            address one = address(uint160(0x6000 + i));
            kvm.etch(one, type(SignsPlainly).runtimeCode);
            _all.push(one);
        }
        AccountKeeper.Start memory s = _start();
        (s.guardians, s.threshold, s.overrule, s.heir, s.silence) = (_all, uint8(r.threshold), uint8(r.overrule), address(0), 0);
        kvm.prank(owner);
        safe = keeper.make(s, ++games);
        _base = keccak256(abi.encode(safe, uint256(0)));
    }

    function _pack(At memory a) private pure returns (uint256 p) {
        p = a.claim | (a.ours ? 4 : 0) | (a.next << 3) | (a.frozen << 11) | (a.rest << 19) | (a.asked << 27);
        p |= (a.mine << 35) | (a.look << 43) | (a.fools << 51) | (a.begun ? 1 << 59 : 0) | (a.agreed ? 1 << 60 : 0) | (a.age << 61);
    }

    function _unpack(uint256 p) private pure returns (At memory a) {
        (a.claim, a.ours, a.next, a.frozen) = (p & 3, p & 4 != 0, (p >> 3) & 255, (p >> 11) & 255);
        (a.rest, a.asked, a.mine, a.look) = ((p >> 19) & 255, (p >> 27) & 255, (p >> 35) & 255, (p >> 43) & 255);
        (a.fools, a.begun, a.agreed, a.age) = ((p >> 51) & 255, p & (1 << 59) != 0, p & (1 << 60) != 0, p >> 61);
    }

    function _at(uint256 slot) private view returns (bytes32) {
        return bytes32(uint256(_base) + slot);
    }

    function _slowCall(bool ours) private view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.setOwner, (safe, ours ? _ourOther : _theirOther));
    }

    function _name(bool ours) private view returns (bytes32) {
        return keccak256(abi.encode(safe, uint64(ROUND), bytes32(0), _slowCall(ours)));
    }

    function _readySlot(bool ours) private view returns (bytes32) {
        return keccak256(abi.encode(_name(ours), uint256(5)));
    }

    /// When the other side asked, and for what: where a guardian's word is held to it.
    function _putAsk(At memory a) private {
        uint256 slot = uint256(keccak256(abi.encode(_name(false), uint256(9))));
        uint256 ready = block.timestamp + a.asked * _step - _open * _step;
        uint256 at = a.asked == 0 ? 0 : ready - (a.agreed ? keeper.agreedWait() : keeper.slowWait());
        svm.store(address(keeper), bytes32(slot), bytes32(at));
        bytes32 what = keccak256(abi.encode(safe, uint64(ROUND), _slowCall(false)));
        svm.store(address(keeper), bytes32(slot + 1), a.asked == 0 ? bytes32(0) : what);
    }

    /// Puts the contract where the game stands.
    function _put(At memory a) private {
        uint256 now_ = block.timestamp;
        uint256 next = a.claim == 0 ? 0 : uint256(uint160(a.ours ? _ourNew : _theirNew));
        svm.store(address(keeper), _at(0), bytes32(uint256(uint160(owner)) | (now_ << 160) | ((a.rest == 0 ? 0 : now_ + a.rest * _step) << 208)));
        svm.store(address(keeper), _at(1), bytes32(uint256(uint160(daily)) | ((a.claim == 0 ? 0 : now_ + a.next * _step) << 160)));
        uint256 flags = (_r.threshold << 208) | (_r.overrule << 216) | (a.claim == 0 ? 0 : 1 << 224) | (a.claim == 2 ? 1 << 232 : 0);
        svm.store(address(keeper), _at(3), bytes32(next | ((a.frozen == 0 ? 0 : now_ + a.frozen * _step) << 160) | flags));
        svm.store(address(keeper), _at(4), bytes32(ROUND | (ROUND << 64)));
        svm.store(address(keeper), _readySlot(false), bytes32(a.asked == 0 ? 0 : now_ + a.asked * _step - _open * _step));
        _putAsk(a);
        svm.store(address(keeper), _readySlot(true), bytes32(a.mine == 0 ? 0 : now_ + a.mine * _step - _open * _step));
    }

    function _away(uint256 at) private view returns (uint256) {
        if (at <= block.timestamp) return 0;
        require((at - block.timestamp) % _step == 0, "between two steps");
        return (at - block.timestamp) / _step;
    }

    /// Reads back where it stands after a call. What the contract doesn't know stays as it was.
    function _get(At memory was, bool claimed) private view returns (At memory a) {
        AccountKeeper.Account memory c = keeper.accountOf(safe);
        require(c.claims == ROUND + (claimed ? 1 : 0), "the number of the claim is wrong");
        a = _unpack(_pack(was));
        a.claim = c.byGuardians && c.frozenUntil > block.timestamp ? (c.overrules ? 2 : 1) : 0;
        a.ours = a.claim != 0 && c.next == _ourNew;
        a.next = a.claim == 0 ? 0 : _away(c.nextFrom);
        (a.frozen, a.rest) = (_away(c.frozenUntil), _away(c.restUntil));
        if (c.round != ROUND) {
            (a.asked, a.mine) = (0, 0);
        } else {
            (a.asked, a.mine) = (_left(_readySlot(false)), _left(_readySlot(true)));
        }
        a.agreed = was.agreed && a.asked != 0 && a.asked == was.asked;
        require(c.owner == owner && c.guardians.length == _all.length, "it isn't over, and it is somebody else's");
    }

    function _left(bytes32 slot) private view returns (uint256) {
        uint256 ready = uint256(svm.load(address(keeper), slot));
        return ready == 0 ? 0 : _away(ready + _open * _step);
    }

    function _go(address who, bytes memory call) private returns (bool ok) {
        ++calls;
        kvm.prank(who);
        (ok, ) = address(keeper).call(call);
    }

    function _add(At memory a, bool tomorrow) private {
        uint256 p = _pack(a);
        if (_seen[safe][p]) return;
        _seen[safe][p] = true;
        ++positions;
        if (tomorrow) _tomorrow.push(p);
        else _today.push(p);
    }

    // ── What is signed ──────────────────────────────────────────────────────

    function _claimDigest(address who, bool overrules, uint256 number) private view returns (bytes32) {
        bytes32 kind = keccak256("Recover(address account,address newOwner,bool overrules,uint256 claim,uint256 deadline)");
        return _typed(keccak256(abi.encode(kind, safe, who, overrules, number, block.timestamp + 1 days)));
    }

    function _standsDigest(uint256 number) private view returns (bytes32) {
        return _typed(keccak256(abi.encode(keccak256("StandWithOwner(address account,uint256 claim,uint256 deadline)"), safe, number, block.timestamp + 1 days)));
    }

    function _typed(bytes32 said) private view returns (bytes32) {
        bytes32 kind = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
        bytes32 domain = keccak256(abi.encode(kind, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(keeper)));
        return keccak256(abi.encodePacked("\x19\x01", domain, said));
    }

    /// So many guardians from this one on, and what each of them signed.
    function _signers(uint256 from, uint256 many, bytes32 digest) private view returns (address[] memory who, bytes[] memory said) {
        (who, said) = (new address[](many), new bytes[](many));
        for (uint256 i; i < many; ++i) (who[i], said[i]) = (_all[from + i], abi.encode(digest));
    }

    function _claimCall(address who, bool overrules, uint256 from, uint256 many, bytes32 digest) private view returns (bytes memory) {
        (address[] memory signers, bytes[] memory said) = _signers(from, many, digest);
        return abi.encodeCall(AccountKeeper.recover, (safe, who, overrules, block.timestamp + 1 days, signers, said));
    }

    function _stopWith(uint256 from, uint256 many, bytes32 digest) private view returns (bytes memory) {
        (address[] memory signers, bytes[] memory said) = _signers(from, many, digest);
        return abi.encodeCall(AccountKeeper.stop, (safe, block.timestamp + 1 days, signers, said));
    }

    function _agreeDigest() private view returns (bytes32) {
        bytes32 kind = keccak256("AgreeToChange(address account,bytes change,uint256 asked,bytes32 request,uint256 deadline)");
        uint256 at = uint256(svm.load(address(keeper), keccak256(abi.encode(_name(false), uint256(9)))));
        return _typed(keccak256(abi.encode(kind, safe, keccak256(_slowCall(false)), at, _name(false), block.timestamp + 1 days)));
    }

    /// One of their guardians, or one whom they fool, agrees to what they asked for.
    function _theyAgree(At memory a) private {
        if (_r.theirs + a.fools == 0) return;
        _put(a);
        bytes memory said = abi.encode(_agreeDigest());
        bytes memory call = abi.encodeCall(
            AccountKeeper.agree,
            (safe, _name(false), _slowCall(false), _all[0], block.timestamp + 1 days, said)
        );
        // While it still waits, and once.
        bool waits = a.asked > _open && !a.agreed;
        require(_go(shop, call) == waits, waits ? "a guardian can't agree" : "a guardian agreed to what doesn't wait");
        if (!waits) return;
        At memory b = _get(a, false);
        b.agreed = true;
        // Whoever works for them does it again and again. Whoever is fooled is fooled once.
        if (_r.theirs == 0) --b.fools;
        _add(b, false);
    }

    // ── Moves ───────────────────────────────────────────────────────────────

    /// Everything the other side can do here. Guardians it has are the first ones, and those it fools the next.
    function _theirMoves(At memory a) private {
        for (uint256 fooled; fooled <= a.fools; ++fooled) {
            uint256 many = _r.theirs + fooled;
            for (uint256 i; i < 2; ++i) {
                _put(a);
                if (_go(_theirNew, _claimCall(_theirNew, i == 1, 0, many, _claimDigest(_theirNew, i == 1, ROUND)))) _after(a, fooled, true);
            }
            if (_r.theirKey) {
                _put(a);
                if (_go(owner, _stopWith(0, many, _standsDigest(ROUND)))) _after(a, fooled, false);
            }
        }
        if (_r.theirKey) {
            _put(a);
            bool waited = a.asked != 0 && a.asked <= _open;
            if (_go(owner, _slowCall(false))) {
                // Whatever waited is done. A payment, new guardians, another key: that is the account.
                require(!waited, "the other side got something through");
                _after(a, 0, false);
            }
            _theyAgree(a);
        }
        if (a.claim != 0 && !a.ours) {
            _put(a);
            require(!_go(_theirNew, _takeCall()), "the other side took the account");
        }
        _nothingElse(a);
    }

    function _after(At memory was, uint256 fooled, bool claimed) private {
        At memory a = _get(was, claimed);
        a.fools = was.fools - fooled;
        _add(a, false);
    }

    function _over(uint256 age) private {
        if (age > longestWith[_r.fools]) longestWith[_r.fools] = age;
    }

    /// What must never work, whoever does it.
    function _nothingElse(At memory a) private {
        uint256 same = uint256(keccak256(abi.encode(a.claim, a.ours, a.next, a.frozen, a.rest)));
        if (_seen[safe][same]) return;
        _seen[safe][same] = true;
        _put(a);
        // Money leaves only when nothing is disputed.
        kvm.prank(daily);
        (, bytes memory why) = address(keeper).call(_payCall(shop, 0));
        require(bytes4(why) == (a.frozen == 0 ? AccountKeeper.NotAllowed.selector : AccountKeeper.Disputed.selector), "frozen or not, and it says otherwise");
        for (uint256 i; i < 2; ++i) {
            bool strong = i == 1;
            // What everybody signed for the claim before, for the other kind of claim, or for another key.
            require(!_go(shop, _claimCall(_theirNew, strong, 0, _r.many, _claimDigest(_theirNew, strong, ROUND - 1))), "an old signature counts");
            require(!_go(shop, _claimCall(_theirNew, strong, 0, _r.many, _claimDigest(_theirNew, !strong, ROUND))), "it was signed as another kind");
            require(!_go(shop, _claimCall(_theirNew, strong, 0, _r.many, _claimDigest(_ourNew, strong, ROUND))), "it was signed for another key");
        }
        if (a.claim != 0) {
            require(a.claim != 2 || !_go(owner, _stopWith(0, _r.many, _standsDigest(ROUND - 1))), "an old word for the owner counts");
            require(!_go(a.ours ? _ourNew : _theirNew, _acceptCall()), "a claimed key has another way in");
            require(a.next == 0 || !_go(a.ours ? _ourNew : _theirNew, _takeCall()), "it was taken before its time");
        }
    }

    /// What the side with the rule may do here. It returns whether it may also let a day go by.
    function _ourMoves(At memory a) private returns (bool mayWait) {
        return _r.claims ? _claimants(a) : _keepers(a);
    }

    /// They want it for a new key. They claim it before anything that was asked for can be done, claim it again while it is still frozen, and take it.
    function _claimants(At memory a) private returns (bool mayWait) {
        uint256 many = _r.many - _r.theirs;
        if (a.ours && a.next == 0) {
            _put(a);
            require(_go(_ourNew, _takeCall()), "whoever they named can't take it");
            AccountKeeper.Account memory c = keeper.accountOf(safe);
            require(c.owner == _ourNew && c.guardians.length == 0 && c.restUntil == 0 && !c.byGuardians && !c.overrules, "not theirs, or not from nothing");
            _restoreGuardians();
            _over(a.age);
            return false;
        }
        if (!a.ours) {
            bool any;
            for (uint256 i; i < 2; ++i) {
                _put(a);
                if (!_go(shop, _claimCall(_ourNew, i == 1, _r.theirs, many, _claimDigest(_ourNew, i == 1, ROUND)))) continue;
                any = true;
                At memory b = _get(a, true);
                if (!a.begun) (b.begun, b.age) = (true, 0);
                _add(b, false);
            }
            require(any, "they can't claim it");
        }
        if (_r.ourKey && !a.ours && !a.begun) {
            // The key was copied. While they gather, the person voids whatever the other one asked for. What the key can't stop, they answer in time.
            if (a.claim == 2) return a.next > 1;
            _put(a);
            require(_go(owner, _stopWith(0, 0, 0)), "the key can't stop what it has to");
            _add(_get(a, false), false);
            // With a guardian of theirs, what has waited as long as `agreedWait` can be done at any moment.
            uint256 left = _r.theirs + a.fools == 0 ? _open + 1 : _open + 1 + _slow - keeper.agreedWait() / _step;
            return a.claim == 0 && (a.asked == 0 || a.asked > left);
        }
        if (a.ours) return true;
        if (!a.begun) return a.age + 1 < _soonest;
        if (_r.late && a.claim == 0) return a.frozen != 0 || a.look + 1 < _soonest;
        return a.frozen > 1 && (a.claim == 0 || a.next > 1);
    }

    /// They want to keep the key they have. They look in time, stop what they find, and then change the guardians, for which any slow call stands.
    function _keepers(At memory a) private returns (bool mayWait) {
        mayWait = a.look < (_r.lookEvery * 1 days) / _step;
        At memory b = _unpack(_pack(a));
        if (a.claim != 0 || a.asked != 0) {
            _put(a);
            require(_go(owner, _stopWith(_r.theirs, a.claim == 2 ? _r.many - _r.theirs : 0, _standsDigest(ROUND))), "they can't stop it");
            b = _get(a, false);
        }
        if (b.frozen == 0) {
            _put(b);
            bool waited = b.mine != 0 && b.mine <= _open;
            bool ok = _go(owner, _slowCall(true));
            require(ok || b.mine > _open, "they can't do what is theirs");
            if (waited) {
                _over(a.age);
                return false;
            }
            if (ok) b = _get(b, false);
        }
        b.look = 0;
        _add(b, false);
    }

    function _restoreGuardians() private {
        svm.store(address(keeper), _at(5), bytes32(_all.length));
        for (uint256 i; i < _all.length; ++i) {
            svm.store(address(keeper), bytes32(uint256(keccak256(abi.encode(_at(5)))) + i), bytes32(uint256(uint160(_all[i]))));
        }
    }

    function _tomorrowOf(At memory a) private pure returns (At memory b) {
        b = a;
        (b.next, b.frozen, b.rest) = (_less(a.next), _less(a.frozen), _less(a.rest));
        (b.asked, b.mine, b.look) = (_less(a.asked), _less(a.mine), a.look + 1);
        if (b.asked == 0) b.agreed = false;
        // A claim that nobody finished is over.
        if (b.frozen == 0) (b.claim, b.ours, b.next) = (0, false, 0);
        b.age = a.age + 1;
    }

    function _less(uint256 x) private pure returns (uint256) {
        return x == 0 ? 0 : x - 1;
    }

    /// Plays every game there is from here, and comes back when each of them is over.
    function _playAll(Rules memory r, AccountKeeper.Waits memory w) private {
        _setUp(w, r);
        (_today, _tomorrow) = (new uint256[](0), new uint256[](0));
        At memory a;
        a.fools = r.fools;
        _add(a, false);
        while (_today.length != 0) {
            // Through a call of its own, because memory is given back only with the end of a call.
            for (uint256 i; i < _today.length; ++i) this.playFrom(_today[i]);
            _today = _tomorrow;
            delete _tomorrow;
        }
    }

    /// Every move of both sides from one position, and the next day.
    function playFrom(uint256 p) external {
        require(msg.sender == address(this), "not from outside");
        _theirMoves(_unpack(p));
        if (!_ourMoves(_unpack(p))) return;
        At memory a = _unpack(p);
        require(!(_r.claims && a.begun) || a.frozen != 0 || _r.late, "money could leave after the first claim");
        bool free = a.frozen == 0;
        a = _tomorrowOf(a);
        if (_r.endless || (_r.ourKey && _r.claims && !a.begun)) a.age = 0;
        if (_r.claims && !(_r.late && a.begun && free)) a.look = 0;
        require(a.age < 300 days / _step, "it goes on for ever");
        _add(a, true);
    }

    function _real() private pure returns (AccountKeeper.Waits memory) {
        return
            AccountKeeper.Waits({
                slow: 7 days,
                agreed: 1 days,
                recovery: 5 days,
                appeal: 7 days,
                overrule: 14 days,
                silence: 90 days,
                notice: 30 days,
                key: 365 days
            });
    }

    /// Every set with up to so many guardians, of whom one is fooled. Set KEEPER_SEARCH_GUARDIANS for more, with two who are fooled: five take minutes,
    /// and each one more several times that.
    function _to() private view returns (uint256) {
        return svm.envOr("KEEPER_SEARCH_GUARDIANS", uint256(4));
    }

    function _fools() private view returns (uint256) {
        return _to() > 4 ? 2 : 1;
    }

    /// The longest from the first claim on: it is stopped on the last day, answered on the last day, and then it takes its wait. When a friend is fooled
    /// into stopping it as well, the last two happen again. It is the same for every number of guardians.
    uint256 private constant ANSWERED = 5 + 6 + 14;

    uint256 private constant ANSWERED_AGAIN = ANSWERED + 6 + 14;

    /// The fewest that may overrule: more than a quorum, and so many that the rest are fewer than one.
    function _least(uint256 n, uint256 q) private pure returns (uint256) {
        return q + 1 > n - q + 1 ? q + 1 : n - q + 1;
    }

    /// Says what it went through. It fails when that is less than there is, or when the longest game isn't what the table says.
    function _done(uint256 atLeast, uint256 nobodyFooled, uint256 oneFooled) private view {
        _say("games", games);
        _say("positions", positions);
        _say("calls", calls);
        for (uint256 i; i < 3; ++i) _say("longest in hours, by how many are fooled", (longestWith[i] * _step) / 1 hours);
        require(positions >= atLeast, "it searched less than there is");
        // With finer steps "the last day" is later, and everything takes longer by less than a day for each time that somebody waits.
        if (_step != 1 days) return;
        require(longestWith[0] == nobodyFooled && longestWith[1] == oneFooled, "the longest game isn't what the table says");
    }

    function _say(string memory what, uint256 many) private view {
        (bool ok, ) = address(0x000000000000000000636F6e736F6c652e6c6f67).staticcall(abi.encodeWithSignature("log(string,uint256)", what, many));
        require(ok, "nobody to say it to");
    }

    // ── The four sentences ──────────────────────────────────────────────────

    // Catches: a stolen key, or a living owner, that keeps the account against as many guardians as overrule it, whatever the rest of them do and whoever
    // is fooled once; and a cent that leaves after their first claim.
    function test_1_as_many_as_overrule_win_against_the_key() public {
        svm.pauseGasMetering();
        for (uint256 n = 3; n <= _to(); ++n) {
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 k = _least(n, q); k <= n; ++k) {
                    for (uint256 theirs; theirs <= n - k; ++theirs) {
                        for (uint256 fools; fools <= _fools(); ++fools) {
                            _playAll(Rules(n, q, k, theirs, true, false, true, fools, 0, false, false), _real());
                        }
                    }
                }
            }
        }
        _done(8_000, ANSWERED, ANSWERED_AGAIN);
    }

    // The same when they answer the stop only after the freeze: they still get it, though the key could pay within its limits again meanwhile.
    function test_1_as_many_as_overrule_win_when_they_are_late() public {
        svm.pauseGasMetering();
        for (uint256 n = 3; n <= _to(); ++n) {
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 k = _least(n, q); k <= n; ++k) {
                    for (uint256 theirs; theirs <= n - k; ++theirs) {
                        _playAll(Rules(n, q, k, theirs, true, false, true, 0, 0, false, true), _real());
                    }
                }
            }
        }
        _done(1_000, 5 + 7 + 6 + 14, 0);
    }

    // The same with a copy: the person still has the key too, looks in time, and the guardians take as long as they like.
    function test_1_copied_key() public {
        svm.pauseGasMetering();
        for (uint256 n = 3; n <= _to(); ++n) {
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 k = _least(n, q); k <= n; ++k) {
                    for (uint256 theirs; theirs <= n - k; ++theirs) {
                        for (uint256 fools; fools <= 1; ++fools) _playAll(Rules(n, q, k, theirs, true, true, true, fools, 0, false, false), _real());
                    }
                }
            }
        }
        _done(1_000, ANSWERED, ANSWERED_AGAIN);
    }

    // Catches: fewer guardians than overrule the key who take the account, or hold it up for ever, against somebody who has the key and looks in time.
    function test_2_the_key_wins_against_fewer() public {
        svm.pauseGasMetering();
        for (uint256 n = 3; n <= _to(); ++n) {
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 k = _least(n, q); k <= n; ++k) {
                    for (uint256 theirs; theirs < k; ++theirs) {
                        for (uint256 fools; fools <= _fools() && theirs + fools <= n; ++fools) {
                            _playAll(Rules(n, q, k, theirs, false, true, false, fools, 4, false, false), _real());
                        }
                    }
                }
                // The key has the last word: all of them can be against it.
                _playAll(Rules(n, q, 0, n, false, true, false, 0, 4, false, false), _real());
            }
        }
        _done(100_000, 31, 51);
    }

    // Catches: a quorum that can't bring back a lost key.
    function test_3_a_quorum_wins_when_nobody_uses_the_key() public {
        svm.pauseGasMetering();
        for (uint256 n = 3; n <= _to(); ++n) {
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 theirs; theirs < q && theirs + q <= n; ++theirs) {
                    _playAll(Rules(n, q, 0, theirs, false, false, true, 0, 0, false, false), _real());
                }
            }
        }
        _done(40, 5, 0);
    }

    // Catches: a copied key with which one of the two gets something out while the other one looks, also with fewer guardians than overrule it. The two
    // are the same to the contract, so this holds for both of them: neither wins.
    // With a guardian on one side the other one looks every day, so there is less to play in whole days: it is played in half days as well.
    function test_4_a_copied_key_without_enough_guardians() public {
        svm.pauseGasMetering();
        uint256 whole = _step;
        _step = whole / 2;
        _open = 14 days / _step;
        _copiedKeyWithoutEnough();
        _step = whole;
        _open = 14 days / _step;
        _copiedKeyWithoutEnough();
        _done(5_000, 0, 0);
    }

    function _copiedKeyWithoutEnough() private {
        for (uint256 n = 3; n <= _to(); ++n) {
            _playAll(Rules(n, 2, 0, n, true, true, false, 0, 0, true, false), _real());
            for (uint256 q = 2; q < n; ++q) {
                for (uint256 k = _least(n, q); k <= n; ++k) {
                    for (uint256 theirs; theirs < k; ++theirs) {
                        // Alone they wait a week, and with one guardian a day: then the other one looks every day.
                        _playAll(Rules(n, q, k, theirs, true, true, false, 0, theirs == 0 ? 6 : 0, true, false), _real());
                    }
                }
            }
        }
    }
}
