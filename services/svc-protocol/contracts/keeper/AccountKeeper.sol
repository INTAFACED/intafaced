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
 *   owner     everything below. What gives more away waits `slowWait`, or only `agreedWait` once a guardian has signed that they agree. What gives less
 *             counts at once.
 *   daily     a key for every day. It only pays, within the limits, and whatever it does says that the owner is there, for `keyWait` after the owner's
 *             own key was last used. All it can stop is everything (`stopAll`), itself too. So a program that pays every month never keeps the heir
 *             waiting for good.
 *   allowed   a person, an app or a card with an allowance: one token, a limit a day, a total, an end and, if wanted, only these payees. Every
 *             payment counts against the limits of the account as well, so all allowances together never take more than those. It is no sign of
 *             life: a subscription goes on without anybody.
 *   guardians at least three. Two or more, but never all of them needed, claim the account for a new owner. Any one of them may agree to one thing that
 *             the owner asked for, and can't ask for anything themselves.
 *   heir      after `silence` without a sign of the owner, gives notice, and becomes the owner `heirNotice` later.
 *
 * A slow call is made twice: the first asks, and the same one again after the wait does it. Whatever gives more away waits equally long, a payment as much
 * as a higher limit, other guardians or another key, so none of them is a way around another.
 *
 * WHO IS THE OWNER, WHEN THE KEY AND THE GUARDIANS DISAGREE. From a claim until it is settled nothing leaves, by any key, and nothing is set.
 *
 *   A quorum claims       the new owner has it after `recoveryWait`. Until then the owner's key alone can stop it. A quorum can't claim again before
 *                         a long peace, in which the owner has the time to replace them.
 *   `overrule` of them    more than a quorum, and so many that the rest are fewer than a quorum. The new owner has it after `overruleWait`. They need no
 *                         peace, and may name another one meanwhile. The key can stop them only together with so many guardians that the rest are too few to
 *                         overrule it. Zero: never, and the key has the last word.
 *   It was stopped        for `appealWait` the account stays frozen, and as many as overrule the key may still claim it. Then the key goes on.
 *
 * Where as many as overrule the key are on one side, the rest are too few for anything: to claim it, to overrule the key and to stop those who do. Only
 * one side can have enough, unless somebody gives their word to both. Nothing a guardian says is kept. It counts in the call that hands it in or not at all, and only for the claim it was given for.
 *
 * Each of these ends by itself in a known time, whoever sleeps. Only as many as overrule the key could begin again and again, and those could take the
 * account as well. After a claim or an inheritance nothing that was set before counts any more.
 * Keep the owner's key away from the device with the daily one.
 */
contract AccountKeeper {
    struct Account {
        address owner;
        uint48 lastSeen;
        /// When a quorum may claim it again.
        uint48 restUntil;
        address daily;
        /// When `next` may take it.
        uint48 nextFrom;
        address heir;
        uint32 silence;
        /// When the heir may take it. Zero: the heir has given no notice.
        uint48 heirFrom;
        /// Whom the guardians claim it for, or a new key of the owner's own.
        address next;
        /// Before that nothing leaves and nothing is set. A claim, or the time after one was stopped.
        uint48 frozenUntil;
        uint8 threshold;
        uint8 overrule;
        bool byGuardians;
        /// So many claim it that the owner's key alone can't stop it.
        bool overrules;
        /// Goes up when a claim starts, on a stop and with a new owner. Everything asked for in an earlier round is void.
        uint64 round;
        /// Goes up with every claim, every new owner and new guardians, and never because somebody stops something. Part of what guardians sign.
        uint64 claims;
        /// Goes up when a claim or an inheritance ends the old settings. Limits and caps belong to one era.
        uint64 era;
        address[] guardians;
        /// Goes up with `stopAll` and with every new owner. Allowances belong to one of these, and end with it.
        uint64 gifts;
        /// When the owner's key was last used. Zero: before anybody wrote that down, and then the next use of any key counts as it, once.
        uint48 keySeen;
    }

    struct Limit {
        uint128 perDay;
        /// The most a day to any one address that has no cap of its own.
        uint128 perPayee;
    }

    struct Cap {
        uint128 perDay;
        bool set;
        /// It was once more than the limit for everybody, and somebody waited for that. Otherwise it is never above that limit, also when that is lowered later.
        bool waited;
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

    /// What somebody may take. It is over at `until`, and when `total` is used up the owner has to give it anew.
    struct Terms {
        address token;
        uint128 perDay;
        uint128 total;
        uint48 until;
        /// Only these are paid. None: anybody.
        address[] payees;
    }

    struct Allowance {
        address who;
        Terms terms;
    }

    /// Something the owner asked for.
    struct Ask {
        uint256 at;
        /// The account, its round and the whole call.
        bytes32 what;
    }

    struct Waits {
        uint256 slow;
        /// The same after a guardian agreed. Both are counted from when it was asked for.
        uint256 agreed;
        uint256 recovery;
        uint256 appeal;
        uint256 overrule;
        uint256 silence;
        uint256 notice;
        /// So long after the owner's key was last used the daily one still says that the owner is there.
        uint256 key;
    }

    /// A day is counted in pieces of three hours. Nine of them always cover the last 24 hours, so no 24 hours hold more than the limit.
    uint256 private constant PIECE = 3 hours;
    uint256 private constant PIECES = 9;
    /// So long something that waited, or a recovery that nobody finishes, can still be carried out: up to that second, and not in it.
    uint256 private constant OPEN = 14 days;
    /// After a claim that nobody finished, at least so long no quorum can claim it again: time to replace the guardians, and for the heir.
    uint256 private constant PEACE = 30 days;
    uint256 private constant MAX_GUARDIANS = 10;
    /// So many allowances an account has at most, and so many payees each.
    uint256 private constant MAX_ALLOWANCES = 20;
    /// No allowance is given for longer, so that none is forgotten for good.
    uint256 private constant MAX_ALLOWED = 366 days;
    /// Guardians sign for at most this long ahead, so that two signatures given years apart never add up.
    uint256 private constant MAX_SIGNED = 7 days;
    address private constant SENTINEL = address(1);
    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant RECOVER = keccak256("Recover(address account,address newOwner,bool overrules,uint256 claim,uint256 deadline)");
    bytes32 private constant STAND = keccak256("StandWithOwner(address account,uint256 claim,uint256 deadline)");
    bytes32 private constant AGREE_PAYMENT =
        keccak256("AgreeToPayment(address account,address token,address to,uint256 amount,uint256 asked,bytes32 request,uint256 deadline)");
    bytes32 private constant AGREE_CHANGE =
        keccak256("AgreeToChange(address account,bytes change,uint256 asked,bytes32 request,uint256 deadline)");

    ISafeFactory public immutable factory;
    address public immutable singleton;
    address public immutable fallbackHandler;
    uint256 public immutable slowWait;
    uint256 public immutable agreedWait;
    uint256 public immutable recoveryWait;
    uint256 public immutable appealWait;
    uint256 public immutable overruleWait;
    uint256 public immutable minSilence;
    uint256 public immutable heirNotice;
    uint256 public immutable keyWait;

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
    /// Those of one round of gifts, in no order. Each who and token once.
    mapping(address safe => mapping(uint256 gifts => Allowance[])) private _allowances;
    /// What each took with its allowance, also with one that ended since.
    mapping(address safe => mapping(address who => mapping(address token => mapping(uint256 piece => uint256)))) private _took;
    /// By the same name as `readyAt`.
    mapping(bytes32 id => Ask) private _asks;

    event Made(address indexed safe, address indexed owner);
    event Asked(address indexed safe, bytes32 indexed id, uint256 from, bytes call);
    /// A guardian agreed to what was asked for under this name, and it can be done from then on.
    event Agreed(address indexed safe, bytes32 indexed id, address indexed guardian, uint256 from);
    /// `until`: whether whose it is stays open, for the guardians to say more. Zero: it doesn't.
    event Stopped(address indexed safe, uint256 until);
    event Paid(address indexed safe, address indexed token, address indexed to, uint256 amount, address by);
    event LimitSet(address indexed safe, address indexed token, uint256 perDay, uint256 perPayee);
    event CapSet(address indexed safe, address indexed token, address indexed payee, uint256 perDay);
    event DailySet(address indexed safe, address daily);
    event GuardiansSet(address indexed safe, address[] guardians, uint256 threshold, uint256 overrule);
    event HeirSet(address indexed safe, address heir, uint256 silence);
    event OwnerNamed(address indexed safe, address indexed newOwner, uint256 from, bool byGuardians, bool overrules);
    /// Whatever was set before this is void: limits, caps, guardians, the heir and the daily key.
    event Cleared(address indexed safe);
    event HeirWaits(address indexed safe, address indexed heir, uint256 from);
    event OwnerChanged(address indexed safe, address indexed from, address indexed to);
    event Left(address indexed safe, address to);
    /// Nothing a day: it ended.
    event Allowed(address indexed safe, address indexed who, address indexed token, uint256 perDay, uint256 total, uint256 until, address[] payees);
    /// Every allowance is over, and so is the daily key.
    event StoppedAll(address indexed safe, address by);

    error NotYours();
    error NotAllowed();
    error TooSoon(uint256 from);
    error OverLimit(uint256 left);
    /// Nobody pays and nobody sets anything while it is disputed whose account it is.
    error Disputed(uint256 until);
    error NotPaid();
    /// Nobody from outside has checked this contract, so it can't be made where coins are worth something.
    error OnlyTestNetworks(uint256 chainId);

    constructor(address factory_, address singleton_, address fallbackHandler_, Waits memory w) {
        if (block.chainid != 31337 && block.chainid != 84532 && block.chainid != 421614) revert OnlyTestNetworks(block.chainid);
        // The owner has longer to stop the guardians than anything takes that one of them agreed to, and longest where the key alone can't. How long a
        // thing waits that nobody agreed to has nothing to do with that: the owner stops a claim at once, and the peace after it is long enough for both.
        if (w.agreed == 0 || w.slow <= w.agreed || w.recovery <= w.agreed || w.overrule <= w.recovery || w.appeal == 0) revert NotAllowed();
        // In every peace the owner can ask for new guardians, wait, and confirm them with days to spare.
        if (w.appeal + w.slow + OPEN > PEACE || w.notice <= w.recovery || w.silence < w.notice || w.key < w.silence) revert NotAllowed();
        if (factory_.code.length == 0 || singleton_.code.length == 0 || fallbackHandler_.code.length == 0) revert NotAllowed();
        (factory, singleton, fallbackHandler) = (ISafeFactory(factory_), singleton_, fallbackHandler_);
        (slowWait, agreedWait, recoveryWait, appealWait, overruleWait) = (w.slow, w.agreed, w.recovery, w.appeal, w.overrule);
        (minSilence, heirNotice, keyWait) = (w.silence, w.notice, w.key);
    }

    /// Makes a protected account for whoever calls. `number` is any of their own: each makes one account, and its address follows from the two.
    /// The Safe at that address can be there before, made by somebody else with nothing in it that is theirs. Then another number does it.
    function make(Start calldata s, uint256 number) public returns (address safe) {
        address[] memory owners = new address[](1);
        owners[0] = address(this);
        bytes memory setup = abi.encodeCall(ISafe.setup, (owners, 1, address(0), "", fallbackHandler, address(0), 0, payable(address(0))));
        safe = factory.createProxyWithNonce(singleton, setup, uint256(keccak256(abi.encode(msg.sender, number))));
        // Safe takes `v = 1` from the owner itself when the owner is the caller.
        bytes memory byCaller = abi.encodePacked(uint256(uint160(address(this))), uint256(0), uint8(1));
        bytes memory enable = abi.encodeCall(ISafe.enableModule, (address(this)));
        if (!ISafe(safe).execTransaction(safe, 0, enable, 0, 0, 0, 0, address(0), payable(address(0)), byCaller)) revert NotAllowed();

        Account storage a = _accounts[safe];
        a.owner = msg.sender;
        _alive(a);
        _held[msg.sender].push(safe);
        emit Made(safe, msg.sender);
        _begin(a, safe, s);
    }

    /// The same, and the daily key has terms from its first minute.
    function makeWith(Start calldata s, uint256 number, Terms calldata daily) external returns (address safe) {
        safe = make(s, number);
        _allow(_accounts[safe], safe, s.daily, daily);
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

    /// Pays at once, within the limits. They count for the owner, the daily key and every allowance together.
    function pay(address safe, address token, address to, uint256 amount) external {
        Account storage a = _accounts[safe];
        if (msg.sender == a.owner) {
            _undisputed(a);
            _alive(a);
        } else {
            (bool has, uint256 at) = _find(a, safe, msg.sender, token);
            // A daily key with terms has them for every token: where it has none for this one it pays nothing of it.
            if (!has && (msg.sender != a.daily || _isAllowed(a, safe, msg.sender))) revert NotYours();
            _undisputed(a);
            if (has) _take(_allowances[safe][a.gifts][at].terms, safe, to, amount);
            if (msg.sender == a.daily) _alive(a);
        }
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
        (uint256 now_, ) = capOf(safe, token, payee);
        if (perDay < now_) ++_cuts[safe][token];
        if (perDay > now_ && !_waited(a, safe, keccak256(abi.encode(now_, _cuts[safe][token])))) return;
        Cap storage cap = _caps[safe][a.era][token][payee];
        (cap.perDay, cap.set, cap.waited) = (perDay, true, cap.waited || perDay > now_);
        emit CapSet(safe, token, payee, perDay);
    }

    /// Zero: none. At once, because all keys share one limit.
    function setDaily(address safe, address daily) external {
        _setDaily(_owned(safe), safe, daily);
    }

    /// The same with terms of its own.
    function setDailyWith(address safe, address daily, Terms calldata terms) external {
        Account storage a = _owned(safe);
        _setDaily(a, safe, daily);
        _allow(a, safe, daily, terms);
    }

    /// Gives an allowance, or writes over the one there is, at once: it shares the limits of the account. What was taken today stays counted.
    /// Nothing a day ends it.
    function allow(address safe, address who, Terms calldata terms) external {
        _allow(_owned(safe), safe, who, terms);
    }

    /// The same ones again count as new: they may claim again, and nothing they signed before counts.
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
        if (msg.sender != a.next || a.byGuardians || block.timestamp >= a.nextFrom + OPEN) revert NotYours();
        // Nobody is the owner and a guardian or the heir as well.
        if (msg.sender == a.heir || _guards(a, msg.sender)) revert NotAllowed();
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

    /// "I am here", by the owner's key or the daily one. Everything else the two do says so too, the daily one as long as `keyWait` lets it.
    function alive(address safe) external {
        _alive(_ofEither(safe));
    }

    /// Voids everything that waits, at once, and stops a claim. One that overrules the key only together with so many guardians, who sign
    /// `standDigest`, that the rest are too few to overrule it. Otherwise nobody looks at `deadline` and signatures. After a stop it prolongs nothing.
    function stop(address safe, uint256 deadline, address[] calldata signers, bytes[] calldata signatures) external {
        Account storage a = _ofOwner(safe);
        _alive(a);
        if (_claimed(a)) {
            if (a.overrules && _said(a, standDigest(safe, deadline), deadline, signers, signatures) + a.overrule <= a.guardians.length) {
                revert Disputed(a.nextFrom);
            }
            a.frozenUntil = a.overrule == 0 ? 0 : uint48(block.timestamp + appealWait);
        }
        ++a.round;
        (a.next, a.nextFrom, a.byGuardians, a.overrules) = (address(0), 0, false, false);
        emit Stopped(safe, block.timestamp < a.frozenUntil ? a.frozenUntil : 0);
    }

    /// One call, and from then on nobody but the owner's key pays or asks for anything: no daily key, no allowance, and nothing that waited goes
    /// out. The owner has to name and give all of it again. The daily key may do it too. It ends itself with that, so it can do it once, and it
    /// says nothing about a claim of the guardians.
    /// A claim that the owner's key can stop alone is stopped with it. One that overrules the key goes on, and nothing leaves meanwhile.
    function stopAll(address safe) external {
        Account storage a = _ofEither(safe);
        _alive(a);
        bool claimed = _claimed(a);
        if (claimed && !a.overrules && msg.sender == a.owner) {
            a.frozenUntil = a.overrule == 0 ? 0 : uint48(block.timestamp + appealWait);
            claimed = false;
        }
        ++a.round;
        ++a.gifts;
        a.daily = address(0);
        if (!claimed) (a.next, a.nextFrom, a.byGuardians, a.overrules) = (address(0), 0, false, false);
        emit DailySet(safe, address(0));
        emit StoppedAll(safe, msg.sender);
        emit Stopped(safe, !claimed && block.timestamp < a.frozenUntil ? a.frozenUntil : 0);
    }

    // ── Guardians ───────────────────────────────────────────────────────────

    /// Enough guardians claim the account for a new owner. Anybody may hand their signatures in. From here on nothing leaves.
    /// `overrules`: the owner's key alone can't stop it. It takes more of them, and they all signed that they want this.
    function recover(address safe, address newOwner, bool overrules, uint256 deadline, address[] calldata signers, bytes[] calldata signatures) external {
        Account storage a = _accounts[safe];
        uint256 needed = overrules ? a.overrule : a.threshold;
        bytes32 digest = recoverDigest(safe, newOwner, overrules, deadline);
        if (needed == 0 || _said(a, digest, deadline, signers, signatures) < needed) revert NotAllowed();
        if (newOwner == address(0) || newOwner == a.owner) revert NotAllowed();
        // After a claim there is peace first. Only as many as overrule the key don't wait for that, and they may also name another one than they did.
        if (!overrules && block.timestamp < a.restUntil) revert TooSoon(a.restUntil);
        uint256 from = block.timestamp + (overrules ? overruleWait : recoveryWait);
        ++a.round;
        ++a.claims;
        (a.next, a.nextFrom, a.byGuardians, a.overrules) = (newOwner, uint48(from), true, overrules);
        (a.frozenUntil, a.restUntil) = (uint48(from + OPEN), uint48(from + OPEN + PEACE));
        emit OwnerNamed(safe, newOwner, from, true, overrules);
    }

    /// One guardian agrees to one thing that waits, and it waits `agreedWait` from when it was asked for. They call it themselves, or anybody hands their
    /// signature in. It is for this one request and no later one like it, so it can't be given before. The heir can't agree, as a guardian neither: they may gain by it.
    function agree(address safe, bytes32 id, bytes calldata call, address guardian, uint256 deadline, bytes calldata signature) external {
        Account storage a = _accounts[safe];
        if (!_guards(a, guardian) || guardian == a.heir) revert NotYours();
        bytes32 digest = agreeDigest(safe, id, call, deadline);
        if (block.timestamp >= deadline || deadline > block.timestamp + MAX_SIGNED) revert NotAllowed();
        if (msg.sender != guardian && !SignatureChecker.isValidSignatureNow(guardian, digest, signature)) revert NotAllowed();
        uint256 from = _asks[id].at + agreedWait;
        if (from < block.timestamp) from = block.timestamp;
        // It was done, or nothing would come sooner.
        if (readyAt[id] <= from) revert NotAllowed();
        readyAt[id] = from;
        emit Agreed(safe, id, guardian, from);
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
    function recoverDigest(address safe, address newOwner, bool overrules, uint256 deadline) public view returns (bytes32) {
        return _digest(keccak256(abi.encode(RECOVER, safe, newOwner, overrules, _accounts[safe].claims, deadline)));
    }

    /// What a guardian signs to stop the claim that runs now, together with the owner's key. It is good for no other claim, and until the deadline.
    function standDigest(address safe, uint256 deadline) public view returns (bytes32) {
        return _digest(keccak256(abi.encode(STAND, safe, _accounts[safe].claims, deadline)));
    }

    /// What a guardian signs to agree: a payment with everything in it, and anything else with the whole call. It is refused for what isn't waiting,
    /// and for another call than the one that waits under this name.
    function agreeDigest(address safe, bytes32 id, bytes calldata call, uint256 deadline) public view returns (bytes32) {
        Ask memory ask = _asks[id];
        if (ask.what != _what(_accounts[safe], safe, call)) revert NotAllowed();
        if (bytes4(call) != this.paySlowly.selector) {
            return _digest(keccak256(abi.encode(AGREE_CHANGE, safe, keccak256(call), ask.at, id, deadline)));
        }
        (, address token, address to, uint256 amount) = abi.decode(call[4:], (address, address, address, uint256));
        return _digest(keccak256(abi.encode(AGREE_PAYMENT, safe, token, to, amount, ask.at, id, deadline)));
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

    /// The most a day to this address, and whether that is a cap of its own.
    function capOf(address safe, address token, address payee) public view returns (uint128 perDay, bool set) {
        Cap memory cap = _caps[safe][_accounts[safe].era][token][payee];
        (, uint128 perPayee) = limitOf(safe, token);
        if (!cap.set) return (perPayee, false);
        return (cap.waited ? cap.perDay : _min(cap.perDay, perPayee), true);
    }

    /// Every allowance there is, also one that ran out. `total` is what is left of it. Who pays nothing today may still have something of it.
    function allowancesOf(address safe) external view returns (Allowance[] memory) {
        return _allowances[safe][_accounts[safe].gifts];
    }

    /// How much this one still pays to this address now, with everything that holds it. Nothing while the account is disputed.
    function leftFor(address safe, address who, address token, address to) external view returns (uint256) {
        Account storage a = _accounts[safe];
        if (block.timestamp < a.frozenUntil || who == address(0)) return 0;
        uint256 account = leftToday(safe, token, to);
        if (who == a.owner) return account;
        (bool has, uint256 at) = _find(a, safe, who, token);
        if (!has) return who == a.daily && !_isAllowed(a, safe, who) ? account : 0;
        uint256 own = _leftOf(_allowances[safe][a.gifts][at].terms, safe, who, to);
        return own < account ? own : account;
    }

    /// Whose account it is, is disputed: nothing leaves and nothing is set.
    function disputed(address safe) external view returns (bool) {
        return block.timestamp < _accounts[safe].frozenUntil;
    }

    /// How much `pay` still sends to this address now.
    function leftToday(address safe, address token, address to) public view returns (uint256) {
        (uint128 perDay, ) = limitOf(safe, token);
        uint256 day = _left(safe, token, address(0), perDay);
        (uint128 cap, ) = capOf(safe, token, to);
        uint256 payee = _left(safe, token, to, cap);
        return day < payee ? day : payee;
    }

    // ── Inside ──────────────────────────────────────────────────────────────

    function _ofOwner(address safe) private view returns (Account storage a) {
        a = _accounts[safe];
        if (msg.sender != a.owner) revert NotYours();
    }

    function _ofEither(address safe) private view returns (Account storage a) {
        a = _accounts[safe];
        if (msg.sender != a.owner && msg.sender != a.daily) revert NotYours();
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

    /// How many guardians signed this, no longer ahead than they may. Ascending, so that nobody counts twice. Whatever else is among them counts for
    /// nothing and spoils nothing: a guardian whose wallet is a contract can take back what the others were counting on.
    function _said(Account storage a, bytes32 digest, uint256 deadline, address[] calldata signers, bytes[] calldata signatures)
        private
        view
        returns (uint256 said)
    {
        if (signers.length != signatures.length) revert NotAllowed();
        if (block.timestamp >= deadline || deadline > block.timestamp + MAX_SIGNED) return 0;
        address last;
        for (uint256 i; i < signers.length; ++i) {
            if (signers[i] <= last) revert NotAllowed();
            last = signers[i];
            if (_guards(a, last) && SignatureChecker.isValidSignatureNow(last, digest, signatures[i])) ++said;
        }
    }

    function _digest(bytes32 said) private view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked("\x19\x01", domain, said));
    }

    /// The daily key says nothing any more once the owner's own wasn't used for `keyWait`. It goes on paying.
    function _alive(Account storage a) private {
        if (msg.sender == a.owner || a.keySeen == 0) a.keySeen = uint48(block.timestamp);
        else if (block.timestamp >= a.keySeen + keyWait) return;
        (a.lastSeen, a.heirFrom) = (uint48(block.timestamp), 0);
    }

    /// The first call asks and gets false, the same call after the wait gets true, once. `from`: what it was asked on top of.
    function _waited(Account storage a, address safe, bytes32 from) private returns (bool) {
        bytes32 id = keccak256(abi.encode(safe, a.round, from, msg.data));
        uint256 ready = readyAt[id];
        if (ready == 0 || block.timestamp >= ready + OPEN) {
            ready = block.timestamp + slowWait;
            readyAt[id] = ready;
            _asks[id] = Ask(block.timestamp, _what(a, safe, msg.data));
            emit Asked(safe, id, ready, msg.data);
            return false;
        }
        if (block.timestamp < ready) revert TooSoon(ready);
        delete readyAt[id];
        delete _asks[id];
        return true;
    }

    /// A claim, a stop and a new owner end the round, and with it whatever was asked for in it.
    function _what(Account storage a, address safe, bytes calldata call) private view returns (bytes32) {
        return keccak256(abi.encode(safe, a.round, call));
    }

    /// What was spent today stays, so that a new key is no way around the limit.
    function _change(Account storage a, address safe, address to) private {
        emit OwnerChanged(safe, a.owner, to);
        ++a.gifts;
        ++a.round;
        ++a.claims;
        (a.owner, a.daily, a.next, a.nextFrom) = (to, address(0), address(0), 0);
        (a.byGuardians, a.overrules) = (false, false);
        _alive(a);
        _held[to].push(safe);
    }

    function _setLimit(Account storage a, address safe, address token, Limit memory limit) private {
        _limits[safe][a.era][token] = limit;
        emit LimitSet(safe, token, limit.perDay, limit.perPayee);
    }

    function _setDaily(Account storage a, address safe, address daily) private {
        if (daily != address(0) && (daily == a.owner || daily == a.heir || _guards(a, daily))) revert NotAllowed();
        // Whoever was it pays nothing any more, and whoever is it now begins without terms.
        _endAll(a, safe, a.daily);
        _endAll(a, safe, daily);
        a.daily = daily;
        emit DailySet(safe, daily);
    }

    // ── Allowances ──────────────────────────────────────────────────────────

    function _allow(Account storage a, address safe, address who, Terms calldata terms) private {
        if (who == address(0) || who == a.owner || who == safe || who == address(this)) revert NotAllowed();
        Allowance[] storage all = _allowances[safe][a.gifts];
        (bool has, uint256 at) = _find(a, safe, who, terms.token);
        if (terms.perDay == 0) {
            // The daily key would go on without any terms. It is ended with `setDaily`.
            if (!has || who == a.daily) revert NotAllowed();
            _end(all, safe, at);
            return;
        }
        bool never = terms.until <= block.timestamp || terms.until > block.timestamp + MAX_ALLOWED;
        if (terms.total == 0 || never || terms.payees.length > MAX_ALLOWANCES) revert NotAllowed();
        if (!has) {
            if (all.length == MAX_ALLOWANCES) revert NotAllowed();
            at = all.length;
            all.push();
        }
        (all[at].who, all[at].terms) = (who, terms);
        emit Allowed(safe, who, terms.token, terms.perDay, terms.total, terms.until, terms.payees);
    }

    function _end(Allowance[] storage all, address safe, uint256 at) private {
        emit Allowed(safe, all[at].who, all[at].terms.token, 0, 0, 0, new address[](0));
        if (at != all.length - 1) all[at] = all[all.length - 1];
        all.pop();
    }

    function _endAll(Account storage a, address safe, address who) private {
        Allowance[] storage all = _allowances[safe][a.gifts];
        for (uint256 i = all.length; i > 0; --i) {
            if (all[i - 1].who == who) _end(all, safe, i - 1);
        }
    }

    function _find(Account storage a, address safe, address who, address token) private view returns (bool, uint256) {
        Allowance[] storage all = _allowances[safe][a.gifts];
        for (uint256 i; i < all.length; ++i) {
            if (all[i].who == who && all[i].terms.token == token) return (true, i);
        }
        return (false, 0);
    }

    function _isAllowed(Account storage a, address safe, address who) private view returns (bool) {
        Allowance[] storage all = _allowances[safe][a.gifts];
        for (uint256 i; i < all.length; ++i) {
            if (all[i].who == who) return true;
        }
        return false;
    }

    /// Counts it before anything is paid.
    function _take(Terms storage terms, address safe, address to, uint256 amount) private {
        uint256 left = _leftOf(terms, safe, msg.sender, to);
        if (amount > left) revert OverLimit(left);
        terms.total -= uint128(amount);
        _took[safe][msg.sender][terms.token][block.timestamp / PIECE] += amount;
    }

    function _leftOf(Terms storage terms, address safe, address who, address to) private view returns (uint256) {
        if (block.timestamp >= terms.until) return 0;
        bool named = terms.payees.length == 0;
        for (uint256 i; i < terms.payees.length && !named; ++i) {
            named = terms.payees[i] == to;
        }
        if (!named) return 0;
        uint256 day = _rest(_took[safe][who][terms.token], terms.perDay);
        return day < terms.total ? day : terms.total;
    }

    /// None at all, or three to ten of which two or more are needed and never all: one alone can neither take the account nor block the others.
    /// To overrule the owner's key it takes more than a quorum, and so many that the rest are fewer than one of those, or it can't be done at all. Then two groups
    /// can never both do it, and where enough of them are honest the others can't even claim it first.
    function _setGuardians(Account storage a, address safe, address[] calldata guardians, uint8 threshold, uint8 overrule) private {
        uint256 many = guardians.length;
        if (many != 0 || threshold != 0) {
            if (many > MAX_GUARDIANS || threshold < 2 || threshold >= many) revert NotAllowed();
        }
        if (overrule != 0 && (overrule <= threshold || overrule > many || threshold + overrule <= many)) revert NotAllowed();
        address last;
        for (uint256 i; i < many; ++i) {
            address one = guardians[i];
            if (one <= last || one == a.owner || one == a.daily) revert NotAllowed();
            last = one;
        }
        (a.guardians, a.threshold, a.overrule) = (guardians, threshold, overrule);
        // Nobody of them claimed it yet, and nothing they signed before counts.
        a.restUntil = 0;
        ++a.claims;
        emit GuardiansSet(safe, guardians, threshold, overrule);
    }

    function _setHeir(Account storage a, address safe, address heir, uint32 silence) private {
        if (heir != address(0) && (heir == a.owner || heir == a.daily || silence < minSilence)) revert NotAllowed();
        (a.heir, a.silence) = (heir, silence);
        emit HeirSet(safe, heir, silence);
    }

    function _guards(Account storage a, address who) private view returns (bool) {
        for (uint256 i; i < a.guardians.length; ++i) {
            if (a.guardians[i] == who) return true;
        }
        return false;
    }

    function _left(address safe, address token, address payee, uint256 most) private view returns (uint256) {
        return _rest(_spent[safe][token][payee], most);
    }

    function _rest(mapping(uint256 piece => uint256) storage pieces, uint256 most) private view returns (uint256) {
        uint256 piece = block.timestamp / PIECE;
        uint256 spent;
        for (uint256 i; i < PIECES; ++i) {
            spent += pieces[piece - i];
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
