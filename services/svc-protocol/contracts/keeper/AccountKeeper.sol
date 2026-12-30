// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SignatureChecker} from "./openzeppelin/utils/cryptography/SignatureChecker.sol";

/// What this contract uses of Safe 1.4.1 (LGPL-3.0, audited, deployed by Safe itself). None of its code is copied.
interface ISafeFactory {
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce) external returns (address);
}

interface ISafe {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;
    function enableModule(address module) external;
    function disableModule(address previous, address module) external;
    function swapOwner(address previous, address oldOwner, address newOwner) external;
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures
    ) external payable returns (bool);
    function execTransactionFromModuleReturnData(address to, uint256 value, bytes memory data, uint8 operation)
        external
        returns (bool, bytes memory);
}

/**
 * Keeps protected accounts. Each one is a Safe of its own that holds the money, and this contract is that Safe's only
 * owner. It has no admin, no upgrade, no pause and no address of ours in it: it does what the person's own keys say.
 *
 * Money leaves in one way: `transfer` of a token, or the network's own coin, to an address. There is no free contract call,
 * no approval and no signature by the account, so nothing can be allowed today that takes money tomorrow.
 *
 *   owner     everything below. What gives more away waits `slowWait`, what gives less counts at once.
 *   daily     a key for every day. It only pays, within the limits. It is no sign of life and it stops nothing.
 *   guardians at least three. Two or more, but never all of them needed, claim the account for a new owner.
 *   heir      after `silence` without the owner, gives notice, and becomes the owner `heirNotice` later.
 *
 * A slow call is made twice: the first asks, and the same one again after the wait does it.
 *
 * WHO IS THE OWNER, WHEN THE KEY AND THE GUARDIANS DISAGREE. From a claim until it is settled nothing leaves, by any key, and nothing is set.
 *
 *   A quorum claims       the new owner has it after `recoveryWait`. Until then the owner's key alone can stop it.
 *   It was stopped        for `appealWait` the account stays frozen. Then the key goes on, and that quorum can't claim again before a long peace,
 *                         in which the owner has the time to replace them.
 *   `overrule` of them    more than a quorum, and as many as the owner chose. The new owner has it after `overruleWait`. The key alone can't stop
 *                         that: a guardian has to take back their word first (`stand`). Zero: never, and the key always has the last word.
 *
 * Each of these ends by itself in a known time, whoever sleeps. After a claim or an inheritance nothing that was set before counts any more.
 * Keep the owner's key away from the device with the daily one.
 */
contract AccountKeeper {
    struct Account {
        address owner;
        uint48 lastSeen;
        /// From when a quorum, and from when `overrule` guardians, may claim it again.
        uint48 quorumFrom;
        address daily;
        /// When `next` may take it.
        uint48 nextFrom;
        uint48 overruleFrom;
        address heir;
        uint32 silence;
        /// When the heir may take it. Zero: the heir has given no notice.
        uint48 heirFrom;
        /// The guardians who stand with the owner's key, one bit each. They count towards `overrule` no more.
        uint16 turned;
        /// Whom the guardians claim it for, or a new key of the owner's own.
        address next;
        /// Before that nothing leaves and nothing is set. A claim, or the time after one was stopped.
        uint48 frozenUntil;
        /// The guardians whose claim the owner's key alone can't stop, one bit each.
        uint16 behind;
        uint8 threshold;
        uint8 overrule;
        bool byGuardians;
        /// Claims to overrule since the last long peace.
        uint8 tries;
        /// Goes up when a claim starts, on a stop and with a new owner. Everything asked for in an earlier round is void.
        uint64 round;
        /// Goes up with every claim, and with nothing that the owner's key can do. Part of what guardians sign.
        uint64 claims;
        /// Goes up when a claim or an inheritance ends the old settings. Limits and caps belong to one era.
        uint64 era;
        address[] guardians;
    }

    struct Limit {
        uint128 perDay;
        /// The most a day to any one address that has no cap of its own.
        uint128 perPayee;
    }

    struct Cap {
        uint128 perDay;
        bool set;
    }

    struct Start {
        address daily;
        address heir;
        uint32 silence;
        address[] guardians;
        uint8 threshold;
        uint8 overrule;
        address[] tokens;
        Limit[] limits;
    }

    struct Waits {
        uint256 slow;
        uint256 recovery;
        uint256 appeal;
        uint256 overrule;
        uint256 silence;
        uint256 notice;
    }

    /// A day is counted in pieces of three hours. Nine of them always cover the last 24 hours, so no 24 hours hold more than the limit.
    uint256 private constant PIECE = 3 hours;
    uint256 private constant PIECES = 9;
    /// So long something that waited, or a recovery that nobody finishes, can still be carried out.
    uint256 private constant OPEN = 14 days;
    /// After a claim that nobody finished, at least so long nobody can claim it again: time to replace the guardians, and for the heir.
    uint256 private constant PEACE = 30 days;
    /// So often guardians may set out to overrule the key before there is peace: one of them can be wrong about whom to stand with, but not for ever.
    uint256 private constant TRIES = 3;
    uint256 private constant MAX_GUARDIANS = 10;
    /// Guardians sign for at most this long ahead, so that two signatures given years apart never add up.
    uint256 private constant MAX_SIGNED = 7 days;
    address private constant SENTINEL = address(1);
    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant RECOVER = keccak256("Recover(address account,address newOwner,uint256 claim,uint256 deadline)");
    bytes32 private constant STAND = keccak256("StandWithOwner(address account,uint256 claim)");

    ISafeFactory public immutable factory;
    address public immutable singleton;
    address public immutable fallbackHandler;
    uint256 public immutable slowWait;
    uint256 public immutable recoveryWait;
    uint256 public immutable appealWait;
    uint256 public immutable overruleWait;
    uint256 public immutable minSilence;
    uint256 public immutable heirNotice;

    uint256 private _made;
    mapping(address safe => Account) private _accounts;
    mapping(address safe => mapping(uint256 era => mapping(address token => Limit))) private _limits;
    mapping(address safe => mapping(uint256 era => mapping(address token => mapping(address payee => Cap)))) private _caps;
    /// By the address paid. Zero: all of them together.
    mapping(address safe => mapping(address token => mapping(address payee => mapping(uint256 piece => uint256)))) private _spent;
    /// How often a limit or a cap of this token was lowered. A raise that was asked for before that is void.
    mapping(address safe => mapping(address token => uint256)) private _cuts;
    mapping(bytes32 id => uint256) public readyAt;
    /// Every account a key has ever owned. Ask `accountOf` who owns it now.
    mapping(address owner => address[]) private _held;

    event Made(address indexed safe, address indexed owner);
    event Asked(address indexed safe, bytes32 indexed id, uint256 from, bytes call);
    /// `until`: whether whose it is stays open, for the guardians to say more. Zero: it doesn't.
    event Stopped(address indexed safe, uint256 until);
    event Paid(address indexed safe, address indexed token, address indexed to, uint256 amount, address by);
    event LimitSet(address indexed safe, address indexed token, uint256 perDay, uint256 perPayee);
    event CapSet(address indexed safe, address indexed token, address indexed payee, uint256 perDay);
    event DailySet(address indexed safe, address daily);
    event GuardiansSet(address indexed safe, address[] guardians, uint256 threshold, uint256 overrule);
    event HeirSet(address indexed safe, address heir, uint256 silence);
    event OwnerNamed(address indexed safe, address indexed newOwner, uint256 from, bool byGuardians, bool overrules);
    event Stood(address indexed safe, address indexed guardian);
    /// Whatever was set before this is void: limits, caps, guardians, the heir and the daily key.
    event Cleared(address indexed safe);
    event HeirWaits(address indexed safe, address indexed heir, uint256 from);
    event OwnerChanged(address indexed safe, address indexed from, address indexed to);
    event Left(address indexed safe, address to);

    error NotYours();
    error NotAllowed();
    error TooSoon(uint256 from);
    error OverLimit(uint256 left);
    /// Nobody pays and nobody sets anything while it is disputed whose account it is.
    error Disputed(uint256 until);
    error NotPaid();

    constructor(address factory_, address singleton_, address fallbackHandler_, Waits memory w) {
        // The owner has longer to stop the guardians than the guardians have to stop the key, and longest where the key alone can't.
        if (w.slow == 0 || w.recovery <= w.slow || w.overrule <= w.recovery || w.appeal == 0) revert NotAllowed();
        // In every peace the owner can ask for new guardians, wait, and confirm them with days to spare.
        if (w.appeal + w.slow + OPEN > PEACE || w.notice <= w.recovery || w.silence < w.notice) revert NotAllowed();
        if (factory_.code.length == 0 || singleton_.code.length == 0 || fallbackHandler_.code.length == 0) revert NotAllowed();
        (factory, singleton, fallbackHandler) = (ISafeFactory(factory_), singleton_, fallbackHandler_);
        (slowWait, recoveryWait, appealWait, overruleWait) = (w.slow, w.recovery, w.appeal, w.overrule);
        (minSilence, heirNotice) = (w.silence, w.notice);
    }

    /// Makes a protected account for whoever calls.
    function make(Start calldata s) external returns (address safe) {
        address[] memory owners = new address[](1);
        owners[0] = address(this);
        bytes memory setup = abi.encodeCall(ISafe.setup, (owners, 1, address(0), "", fallbackHandler, address(0), 0, payable(address(0))));
        safe = factory.createProxyWithNonce(singleton, setup, uint256(keccak256(abi.encode(msg.sender, ++_made))));
        // Safe takes `v = 1` from the owner itself when the owner is the caller.
        bytes memory byCaller = abi.encodePacked(uint256(uint160(address(this))), uint256(0), uint8(1));
        bytes memory enable = abi.encodeCall(ISafe.enableModule, (address(this)));
        if (!ISafe(safe).execTransaction(safe, 0, enable, 0, 0, 0, 0, address(0), payable(address(0)), byCaller)) revert NotAllowed();

        Account storage a = _accounts[safe];
        (a.owner, a.lastSeen) = (msg.sender, uint48(block.timestamp));
        _held[msg.sender].push(safe);
        emit Made(safe, msg.sender);
        _begin(a, safe, s);
    }

    /// Everything at once. It writes over whatever was there, also with nothing.
    function _begin(Account storage a, address safe, Start calldata s) private {
        _setGuardians(a, safe, s.guardians, s.threshold, s.overrule);
        _setHeir(a, safe, s.heir, s.silence);
        _setDaily(a, safe, s.daily);
        if (s.tokens.length != s.limits.length) revert NotAllowed();
        for (uint256 i; i < s.tokens.length; ++i) {
            _setLimit(a, safe, s.tokens[i], s.limits[i]);
        }
    }

    // ── Paying ──────────────────────────────────────────────────────────────

    /// Pays at once, within the limits. They count for the owner and the daily key together.
    function pay(address safe, address token, address to, uint256 amount) external {
        Account storage a = _accounts[safe];
        if (msg.sender != a.owner && msg.sender != a.daily) revert NotYours();
        _undisputed(a);
        if (msg.sender == a.owner) _alive(a);
        uint256 left = leftToday(safe, token, to);
        if (amount > left) revert OverLimit(left);
        uint256 piece = block.timestamp / PIECE;
        _spent[safe][token][address(0)][piece] += amount;
        _spent[safe][token][to][piece] += amount;
        _send(safe, token, to, amount);
    }

    /// Pays any amount, a wait after it was asked for.
    function paySlowly(address safe, address token, address to, uint256 amount) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _send(safe, token, to, amount);
    }

    // ── What the owner sets ─────────────────────────────────────────────────

    /// The part that lowers a limit counts at once. The part that raises one waits, and is void if the limit was lowered since.
    function setLimit(address safe, address token, Limit calldata wanted) external {
        Account storage a = _owned(safe);
        Limit memory now_ = _limits[safe][a.era][token];
        Limit memory low = Limit(_min(now_.perDay, wanted.perDay), _min(now_.perPayee, wanted.perPayee));
        if (low.perDay != now_.perDay || low.perPayee != now_.perPayee) {
            ++_cuts[safe][token];
            _setLimit(a, safe, token, low);
        }
        bool raises = wanted.perDay > low.perDay || wanted.perPayee > low.perPayee;
        if (raises && _waited(a, safe, keccak256(abi.encode(low, _cuts[safe][token])))) _setLimit(a, safe, token, wanted);
    }

    /// A cap of its own for one payee. The limit for the whole day still counts.
    function setCap(address safe, address token, address payee, uint128 perDay) external {
        Account storage a = _owned(safe);
        uint256 now_ = _capNow(safe, token, payee);
        if (perDay < now_) ++_cuts[safe][token];
        if (perDay > now_ && !_waited(a, safe, keccak256(abi.encode(now_, _cuts[safe][token])))) return;
        _caps[safe][a.era][token][payee] = Cap(perDay, true);
        emit CapSet(safe, token, payee, perDay);
    }

    /// Zero: none. At once, because all keys share one limit.
    function setDaily(address safe, address daily) external {
        _setDaily(_owned(safe), safe, daily);
    }

    /// The same ones again count as new: whoever stood with the owner is free again, and they may claim again.
    function setGuardians(address safe, address[] calldata guardians, uint8 threshold, uint8 overrule) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _setGuardians(a, safe, guardians, threshold, overrule);
    }

    function setHeir(address safe, address heir, uint32 silence) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _setHeir(a, safe, heir, silence);
    }

    /// Another key of one's own. It has to say `accept` itself, so a typing mistake loses nothing. What was set stays, but for the daily key.
    function setOwner(address safe, address newOwner) external {
        Account storage a = _owned(safe);
        if (!_waited(a, safe, 0)) return;
        (a.next, a.nextFrom, a.byGuardians) = (newOwner, uint48(block.timestamp), false);
        emit OwnerNamed(safe, newOwner, block.timestamp, false, false);
    }

    function accept(address safe) external {
        Account storage a = _accounts[safe];
        if (msg.sender != a.next || a.byGuardians || block.timestamp > a.nextFrom + OPEN) revert NotYours();
        // Nobody is the owner and a guardian or the heir as well.
        if (msg.sender == a.heir || _bitOf(a, msg.sender) != 0) revert NotAllowed();
        _change(a, safe, msg.sender);
    }

    /// Hands the Safe itself over, at the same address and with all that is in it, and lets go of it for good.
    function leave(address safe, address to) external {
        Account storage a = _owned(safe);
        if (!_waited(a, safe, 0)) return;
        delete _accounts[safe];
        _callSafe(safe, safe, 0, abi.encodeCall(ISafe.swapOwner, (SENTINEL, address(this), to)));
        _callSafe(safe, safe, 0, abi.encodeCall(ISafe.disableModule, (SENTINEL, address(this))));
        emit Left(safe, to);
    }

    /// "I am here." Everything else the owner does says so too.
    function alive(address safe) external {
        _alive(_ofOwner(safe));
    }

    /// Voids everything that waits, at once, and stops a claim that a quorum made. A second one during the same dispute doesn't prolong it.
    function stop(address safe) external {
        Account storage a = _ofOwner(safe);
        _alive(a);
        if (_claimed(a)) {
            if (_overrules(a, a.behind)) revert Disputed(a.nextFrom);
            // It was one that the key couldn't stop, and a guardian turned. The others may find another one to stand behind them.
            if (a.behind != 0 && a.tries < TRIES) a.overruleFrom = 0;
            bool mayGoOn = block.timestamp >= a.overruleFrom && _overrules(a, type(uint16).max);
            a.frozenUntil = mayGoOn ? uint48(block.timestamp + appealWait) : 0;
        }
        ++a.round;
        (a.next, a.nextFrom, a.byGuardians) = (address(0), 0, false);
        emit Stopped(safe, block.timestamp < a.frozenUntil ? a.frozenUntil : 0);
    }

    // ── Guardians ───────────────────────────────────────────────────────────

    /// Enough guardians claim the account for a new owner. Anybody may hand their signatures in. From here on nothing leaves.
    function recover(address safe, address newOwner, uint256 deadline, address[] calldata signers, bytes[] calldata signatures) external {
        Account storage a = _accounts[safe];
        if (a.threshold == 0 || signers.length < a.threshold) revert NotAllowed();
        if (block.timestamp > deadline || deadline > block.timestamp + MAX_SIGNED) revert NotAllowed();
        if (newOwner == address(0) || newOwner == a.owner) revert NotAllowed();
        uint16 said = _said(a, recoverDigest(safe, newOwner, deadline), signers, signatures);
        // Whoever claims it doesn't stand with the owner any more.
        a.turned &= ~said;
        bool overrules = _overrules(a, said);
        // One claim at a time. Only one that overrules may take the place of one that doesn't.
        uint256 from = overrules ? a.overruleFrom : a.quorumFrom;
        if (block.timestamp < from) revert TooSoon(from);
        from = block.timestamp + (overrules ? overruleWait : recoveryWait);
        ++a.round;
        ++a.claims;
        (a.next, a.nextFrom, a.byGuardians, a.behind) = (newOwner, uint48(from), true, overrules ? said : 0);
        (a.frozenUntil, a.quorumFrom) = (uint48(from + OPEN), uint48(from + OPEN + PEACE));
        if (overrules) {
            // It ran out, so there was peace in between.
            if (a.overruleFrom != 0) a.tries = 0;
            ++a.tries;
            a.overruleFrom = a.quorumFrom;
        }
        emit OwnerNamed(safe, newOwner, from, true, overrules);
    }

    /// Guardians say that the account is in the right hands, or take back what they said. Anybody may hand it in. A claim that
    /// too few stand behind can be stopped, and when no claim could overrule the owner any more, the time after a stop is over.
    function stand(address safe, address[] calldata signers, bytes[] calldata signatures) external {
        Account storage a = _accounts[safe];
        a.turned |= _said(a, standDigest(safe), signers, signatures);
        if (!_claimed(a) && !_overrules(a, type(uint16).max)) a.frozenUntil = 0;
        for (uint256 i; i < signers.length; ++i) {
            emit Stood(safe, signers[i]);
        }
    }

    /// Whom the guardians claimed it for, or the heir when the notice has run out, takes it. That proves that their key works.
    /// Nothing the old key had set counts any more, and what the new one says counts at once.
    function take(address safe, Start calldata s) external {
        Account storage a = _accounts[safe];
        if (_claimed(a) && msg.sender == a.next) {
            if (block.timestamp < a.nextFrom) revert TooSoon(a.nextFrom);
        } else {
            if (msg.sender != a.heir) revert NotYours();
            _undisputed(a);
            if (a.heirFrom == 0) revert NotAllowed();
            if (block.timestamp < a.heirFrom) revert TooSoon(a.heirFrom);
        }
        ++a.era;
        a.frozenUntil = 0;
        emit Cleared(safe);
        _change(a, safe, msg.sender);
        _begin(a, safe, s);
    }

    /// What a guardian signs to claim it (EIP-712). It is good for this account, network and claim, and until the deadline.
    function recoverDigest(address safe, address newOwner, uint256 deadline) public view returns (bytes32) {
        return _digest(keccak256(abi.encode(RECOVER, safe, newOwner, _accounts[safe].claims, deadline)));
    }

    /// What a guardian signs to stand with the owner's key. It is good until the next claim.
    function standDigest(address safe) public view returns (bytes32) {
        return _digest(keccak256(abi.encode(STAND, safe, _accounts[safe].claims)));
    }

    // ── Heir ────────────────────────────────────────────────────────────────

    /// After the silence the heir gives notice. The owner has `heirNotice` to show any sign of life, and then the heir may `take` it.
    function inherit(address safe) external {
        Account storage a = _accounts[safe];
        if (msg.sender != a.heir) revert NotYours();
        if (a.heirFrom != 0) revert TooSoon(a.heirFrom);
        uint256 from = uint256(a.lastSeen) + a.silence;
        if (block.timestamp < from) revert TooSoon(from);
        a.heirFrom = uint48(block.timestamp + heirNotice);
        emit HeirWaits(safe, msg.sender, a.heirFrom);
    }

    // ── Reading ─────────────────────────────────────────────────────────────

    function accountOf(address safe) external view returns (Account memory) {
        return _accounts[safe];
    }

    function heldBy(address owner) external view returns (address[] memory) {
        return _held[owner];
    }

    function limitOf(address safe, address token) public view returns (uint128 perDay, uint128 perPayee) {
        Limit memory limit = _limits[safe][_accounts[safe].era][token];
        return (limit.perDay, limit.perPayee);
    }

    function capOf(address safe, address token, address payee) public view returns (uint128 perDay, bool set) {
        Cap memory cap = _caps[safe][_accounts[safe].era][token][payee];
        return (cap.perDay, cap.set);
    }

    /// Whose account it is, is disputed: nothing leaves and nothing is set.
    function disputed(address safe) external view returns (bool) {
        return block.timestamp < _accounts[safe].frozenUntil;
    }

    /// How much `pay` still sends to this address now.
    function leftToday(address safe, address token, address to) public view returns (uint256) {
        (uint128 perDay, ) = limitOf(safe, token);
        uint256 day = _left(safe, token, address(0), perDay);
        uint256 payee = _left(safe, token, to, _capNow(safe, token, to));
        return day < payee ? day : payee;
    }

    // ── Inside ──────────────────────────────────────────────────────────────

    function _ofOwner(address safe) private view returns (Account storage a) {
        a = _accounts[safe];
        if (msg.sender != a.owner) revert NotYours();
    }

    function _owned(address safe) private returns (Account storage a) {
        a = _ofOwner(safe);
        _undisputed(a);
        _alive(a);
    }

    function _undisputed(Account storage a) private view {
        if (block.timestamp < a.frozenUntil) revert Disputed(a.frozenUntil);
    }

    /// Guardians claim it and whoever they named can still take it.
    function _claimed(Account storage a) private view returns (bool) {
        return a.byGuardians && block.timestamp < a.frozenUntil;
    }

    /// Whether so many of these guardians don't stand with the owner that the owner's key alone can't stop them.
    function _overrules(Account storage a, uint16 which) private view returns (bool) {
        if (a.overrule == 0) return false;
        uint256 many;
        for (uint256 i; i < a.guardians.length; ++i) {
            if ((which & ~a.turned) & (1 << i) != 0) ++many;
        }
        return many >= a.overrule;
    }

    /// The guardians who signed this, one bit each. Anything else among the signatures refuses them all.
    function _said(Account storage a, bytes32 digest, address[] calldata signers, bytes[] calldata signatures) private view returns (uint16 said) {
        if (signers.length != signatures.length) revert NotAllowed();
        for (uint256 i; i < signers.length; ++i) {
            uint16 bit = _bitOf(a, signers[i]);
            // Nobody counts twice.
            if (bit == 0 || said & bit != 0) revert NotAllowed();
            if (!SignatureChecker.isValidSignatureNow(signers[i], digest, signatures[i])) revert NotAllowed();
            said |= bit;
        }
    }

    function _digest(bytes32 said) private view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked("\x19\x01", domain, said));
    }

    function _alive(Account storage a) private {
        (a.lastSeen, a.heirFrom) = (uint48(block.timestamp), 0);
    }

    /// The first call asks and gets false, the same call after the wait gets true, once. `from`: what it was asked on top of.
    function _waited(Account storage a, address safe, bytes32 from) private returns (bool) {
        bytes32 id = keccak256(abi.encode(safe, a.round, from, msg.data));
        uint256 ready = readyAt[id];
        if (ready == 0 || block.timestamp > ready + OPEN) {
            ready = block.timestamp + slowWait;
            readyAt[id] = ready;
            emit Asked(safe, id, ready, msg.data);
            return false;
        }
        if (block.timestamp < ready) revert TooSoon(ready);
        delete readyAt[id];
        return true;
    }

    /// What was spent today stays, so that a new key is no way around the limit.
    function _change(Account storage a, address safe, address to) private {
        emit OwnerChanged(safe, a.owner, to);
        ++a.round;
        (a.owner, a.daily, a.next, a.nextFrom) = (to, address(0), address(0), 0);
        _alive(a);
        _held[to].push(safe);
    }

    function _setLimit(Account storage a, address safe, address token, Limit memory limit) private {
        _limits[safe][a.era][token] = limit;
        emit LimitSet(safe, token, limit.perDay, limit.perPayee);
    }

    function _setDaily(Account storage a, address safe, address daily) private {
        if (daily != address(0) && (daily == a.owner || daily == a.heir || _bitOf(a, daily) != 0)) revert NotAllowed();
        a.daily = daily;
        emit DailySet(safe, daily);
    }

    /// None at all, or three to ten of which two or more are needed and never all: one alone can neither take the account nor block the others.
    /// To overrule the owner's key it takes more than a quorum, or it can't be done at all.
    function _setGuardians(Account storage a, address safe, address[] calldata guardians, uint8 threshold, uint8 overrule) private {
        uint256 many = guardians.length;
        if (many != 0 || threshold != 0) {
            if (many > MAX_GUARDIANS || threshold < 2 || threshold >= many) revert NotAllowed();
        }
        if (overrule != 0 && (overrule <= threshold || overrule > many)) revert NotAllowed();
        address last;
        for (uint256 i; i < many; ++i) {
            address one = guardians[i];
            if (one <= last || one == a.owner || one == a.daily) revert NotAllowed();
            last = one;
        }
        (a.guardians, a.threshold, a.overrule) = (guardians, threshold, overrule);
        // Nobody of them claimed it yet, and nobody stood with anybody.
        (a.turned, a.tries) = (0, 0);
        (a.quorumFrom, a.overruleFrom) = (0, 0);
        emit GuardiansSet(safe, guardians, threshold, overrule);
    }

    function _setHeir(Account storage a, address safe, address heir, uint32 silence) private {
        if (heir != address(0) && (heir == a.owner || heir == a.daily || silence < minSilence)) revert NotAllowed();
        (a.heir, a.silence) = (heir, silence);
        emit HeirSet(safe, heir, silence);
    }

    /// Zero: no guardian.
    function _bitOf(Account storage a, address who) private view returns (uint16) {
        for (uint256 i; i < a.guardians.length; ++i) {
            if (a.guardians[i] == who) return uint16(1 << i);
        }
        return 0;
    }

    function _capNow(address safe, address token, address payee) private view returns (uint256) {
        (uint128 cap, bool set) = capOf(safe, token, payee);
        (, uint128 perPayee) = limitOf(safe, token);
        return set ? cap : perPayee;
    }

    function _left(address safe, address token, address payee, uint256 most) private view returns (uint256) {
        uint256 piece = block.timestamp / PIECE;
        uint256 spent;
        for (uint256 i; i < PIECES; ++i) {
            spent += _spent[safe][token][payee][piece - i];
        }
        return spent < most ? most - spent : 0;
    }

    function _min(uint128 x, uint128 y) private pure returns (uint128) {
        return x < y ? x : y;
    }

    /// The one way out. A token that says no, or an address without a token, is an error and never a payment.
    function _send(address safe, address token, address to, uint256 amount) private {
        if (to == address(0) || to == safe || to == address(this) || token == safe || amount == 0) revert NotAllowed();
        if (token == address(0)) {
            _callSafe(safe, to, amount, "");
        } else {
            bytes memory said = _callSafe(safe, token, 0, abi.encodeWithSelector(0xa9059cbb, to, amount));
            if (said.length == 0 ? token.code.length == 0 : abi.decode(said, (uint256)) != 1) revert NotPaid();
        }
        emit Paid(safe, token, to, amount, msg.sender);
    }

    function _callSafe(address safe, address to, uint256 value, bytes memory data) private returns (bytes memory said) {
        bool ok;
        (ok, said) = ISafe(safe).execTransactionFromModuleReturnData(to, value, data, 0);
        if (!ok) revert NotPaid();
    }
}
