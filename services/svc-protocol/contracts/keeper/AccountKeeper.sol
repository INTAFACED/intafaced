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
 *   guardians at least three. Two or more, but never all of them needed, name a new owner. The owner has `recoveryWait` to stop it.
 *   heir      after `silence` without the owner, gives notice, and becomes the owner `heirNotice` later.
 *
 * A slow call is made twice: the first asks, and the same one again after the wait does it.
 * Keep the owner's key away from the device with the daily one.
 */
contract AccountKeeper {
    struct Account {
        address owner;
        uint48 lastSeen;
        address daily;
        uint8 threshold;
        /// Goes up when a recovery starts, stops or ends. Everything asked for or signed in an earlier round is void.
        uint64 round;
        address heir;
        uint32 silence;
        /// When the heir may take it. Zero: the heir has given no notice.
        uint48 heirFrom;
        address next;
        uint48 nextFrom;
        /// The guardians named `next`, not the owner.
        bool byGuardians;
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
        address[] tokens;
        Limit[] limits;
    }

    /// A day is counted in pieces of three hours. Nine of them always cover the last 24 hours, so no 24 hours hold more than the limit.
    uint256 private constant PIECE = 3 hours;
    uint256 private constant PIECES = 9;
    /// So long something that waited, or a recovery that nobody finishes, can still be carried out.
    uint256 private constant OPEN = 14 days;
    uint256 private constant MAX_GUARDIANS = 10;
    /// Guardians sign for at most this long ahead, so that two signatures given years apart never add up.
    uint256 private constant MAX_SIGNED = 7 days;
    address private constant SENTINEL = address(1);
    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant RECOVER = keccak256("Recover(address account,address newOwner,uint256 round,uint256 deadline)");

    ISafeFactory public immutable factory;
    address public immutable singleton;
    address public immutable fallbackHandler;
    uint256 public immutable slowWait;
    uint256 public immutable recoveryWait;
    uint256 public immutable minSilence;
    uint256 public immutable heirNotice;

    uint256 private _made;
    mapping(address safe => Account) private _accounts;
    mapping(address safe => mapping(address token => Limit)) public limitOf;
    mapping(address safe => mapping(address token => mapping(address payee => Cap))) public capOf;
    /// By the address paid. Zero: all of them together.
    mapping(address safe => mapping(address token => mapping(address payee => mapping(uint256 piece => uint256)))) private _spent;
    mapping(bytes32 id => uint256) public readyAt;
    /// Every account a key has ever owned. Ask `accountOf` who owns it now.
    mapping(address owner => address[]) private _held;

    event Made(address indexed safe, address indexed owner);
    event Asked(address indexed safe, bytes32 indexed id, uint256 from, bytes call);
    event Stopped(address indexed safe);
    event Paid(address indexed safe, address indexed token, address indexed to, uint256 amount, address by);
    event LimitSet(address indexed safe, address indexed token, uint256 perDay, uint256 perPayee);
    event CapSet(address indexed safe, address indexed token, address indexed payee, uint256 perDay);
    event DailySet(address indexed safe, address daily);
    event GuardiansSet(address indexed safe, address[] guardians, uint256 threshold);
    event HeirSet(address indexed safe, address heir, uint256 silence);
    event OwnerNamed(address indexed safe, address indexed newOwner, uint256 from, bool byGuardians);
    event HeirWaits(address indexed safe, address indexed heir, uint256 from);
    event OwnerChanged(address indexed safe, address indexed from, address indexed to);
    event Left(address indexed safe, address to);

    error NotYours();
    error NotAllowed();
    error TooSoon(uint256 from);
    error OverLimit(uint256 left);
    error NotPaid();

    constructor(
        address factory_,
        address singleton_,
        address fallbackHandler_,
        uint256 slowWait_,
        uint256 recoveryWait_,
        uint256 minSilence_,
        uint256 heirNotice_
    ) {
        // A recovery has to outlast what a thief can ask for, or the money is gone before the guardians are through.
        if (slowWait_ == 0 || recoveryWait_ <= slowWait_ || heirNotice_ <= recoveryWait_ || minSilence_ < heirNotice_) revert NotAllowed();
        if (factory_.code.length == 0 || singleton_.code.length == 0 || fallbackHandler_.code.length == 0) revert NotAllowed();
        (factory, singleton, fallbackHandler) = (ISafeFactory(factory_), singleton_, fallbackHandler_);
        (slowWait, recoveryWait, minSilence, heirNotice) = (slowWait_, recoveryWait_, minSilence_, heirNotice_);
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
        if (s.guardians.length != 0) _setGuardians(a, safe, s.guardians, s.threshold);
        if (s.daily != address(0)) _setDaily(a, safe, s.daily);
        if (s.heir != address(0)) _setHeir(a, safe, s.heir, s.silence);
        if (s.tokens.length != s.limits.length) revert NotAllowed();
        for (uint256 i; i < s.tokens.length; ++i) {
            _setLimit(safe, s.tokens[i], s.limits[i]);
        }
    }

    // ── Paying ──────────────────────────────────────────────────────────────

    /// Pays at once, within the limits. They count for the owner and the daily key together.
    function pay(address safe, address token, address to, uint256 amount) external {
        Account storage a = _accounts[safe];
        if (msg.sender == a.owner) _alive(a);
        else if (msg.sender != a.daily || msg.sender == address(0) || recovering(safe)) revert NotYours();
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
        Limit memory now_ = limitOf[safe][token];
        Limit memory low = Limit(_min(now_.perDay, wanted.perDay), _min(now_.perPayee, wanted.perPayee));
        if (low.perDay != now_.perDay || low.perPayee != now_.perPayee) _setLimit(safe, token, low);
        bool raises = wanted.perDay > low.perDay || wanted.perPayee > low.perPayee;
        if (raises && _waited(a, safe, keccak256(abi.encode(low)))) _setLimit(safe, token, wanted);
    }

    /// A cap of its own for one payee. The limit for the whole day still counts.
    function setCap(address safe, address token, address payee, uint128 perDay) external {
        Account storage a = _owned(safe);
        if (payee == address(0)) revert NotAllowed();
        uint256 now_ = _capNow(safe, token, payee);
        if (perDay > now_ && !_waited(a, safe, bytes32(now_))) return;
        capOf[safe][token][payee] = Cap(perDay, true);
        emit CapSet(safe, token, payee, perDay);
    }

    /// Zero: none. At once, because all keys share one limit.
    function setDaily(address safe, address daily) external {
        _setDaily(_owned(safe), safe, daily);
    }

    function setGuardians(address safe, address[] calldata guardians, uint8 threshold) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _setGuardians(a, safe, guardians, threshold);
    }

    function setHeir(address safe, address heir, uint32 silence) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _setHeir(a, safe, heir, silence);
    }

    /// Another key of one's own. It has to accept with `take`, so a typing mistake loses nothing.
    function setOwner(address safe, address newOwner) external {
        Account storage a = _owned(safe);
        if (_waited(a, safe, 0)) _name(a, safe, newOwner, block.timestamp, false);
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
        _owned(safe);
    }

    /// Stops a recovery and everything that waits. Always at once.
    function stop(address safe) external {
        Account storage a = _owned(safe);
        ++a.round;
        (a.next, a.nextFrom) = (address(0), 0);
        emit Stopped(safe);
    }

    // ── Guardians ───────────────────────────────────────────────────────────

    /// Enough guardians name a new owner. Anybody may hand their signatures in. From here on nothing slow moves and the daily key rests.
    function recover(address safe, address newOwner, uint256 deadline, address[] calldata signers, bytes[] calldata signatures) external {
        Account storage a = _accounts[safe];
        if (a.threshold == 0 || signers.length < a.threshold || signers.length != signatures.length) revert NotAllowed();
        if (block.timestamp > deadline || deadline > block.timestamp + MAX_SIGNED) revert NotAllowed();
        bytes32 digest = recoverDigest(safe, newOwner, deadline);
        address last;
        for (uint256 i; i < signers.length; ++i) {
            // Ascending, so nobody counts twice.
            if (signers[i] <= last || !_isGuardian(a, signers[i])) revert NotAllowed();
            last = signers[i];
            if (!SignatureChecker.isValidSignatureNow(last, digest, signatures[i])) revert NotAllowed();
        }
        ++a.round;
        _name(a, safe, newOwner, block.timestamp + recoveryWait, true);
    }

    /// The new key takes the account itself, which proves that it works. After a recovery nobody is the heir until the new owner says so:
    /// a thief with the old key may have named one.
    function take(address safe) external {
        Account storage a = _accounts[safe];
        if (msg.sender != a.next || !recovering(safe)) revert NotYours();
        if (block.timestamp < a.nextFrom) revert TooSoon(a.nextFrom);
        if (a.byGuardians) {
            (a.heir, a.silence) = (address(0), 0);
            emit HeirSet(safe, address(0), 0);
        }
        _change(a, safe, msg.sender);
    }

    /// What a guardian signs (EIP-712). It is good for this account, network, owner and round, and until the deadline.
    function recoverDigest(address safe, address newOwner, uint256 deadline) public view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN, keccak256("INTAFACED protected account"), keccak256("1"), block.chainid, address(this)));
        bytes32 said = keccak256(abi.encode(RECOVER, safe, newOwner, _accounts[safe].round, deadline));
        return keccak256(abi.encodePacked("\x19\x01", domain, said));
    }

    // ── Heir ────────────────────────────────────────────────────────────────

    /// Called twice by the heir: to give notice after the silence, and to take the account when the notice has run out.
    function inherit(address safe) external {
        Account storage a = _accounts[safe];
        if (msg.sender != a.heir || msg.sender == address(0)) revert NotYours();
        if (a.heirFrom == 0) {
            uint256 from = uint256(a.lastSeen) + a.silence;
            if (block.timestamp < from) revert TooSoon(from);
            a.heirFrom = uint48(block.timestamp + heirNotice);
            emit HeirWaits(safe, msg.sender, a.heirFrom);
            return;
        }
        if (block.timestamp < a.heirFrom) revert TooSoon(a.heirFrom);
        // The guardians are just bringing the owner back. If nobody finishes that, it lapses.
        if (recovering(safe)) revert NotAllowed();
        // The guardians were the owner's friends, not the heir's.
        (a.heir, a.silence, a.threshold) = (address(0), 0, 0);
        delete a.guardians;
        _change(a, safe, msg.sender);
    }

    // ── Reading ─────────────────────────────────────────────────────────────

    function accountOf(address safe) external view returns (Account memory) {
        return _accounts[safe];
    }

    function heldBy(address owner) external view returns (address[] memory) {
        return _held[owner];
    }

    /// A new owner is named and may still take the account.
    function recovering(address safe) public view returns (bool) {
        Account storage a = _accounts[safe];
        return a.next != address(0) && block.timestamp <= a.nextFrom + OPEN;
    }

    /// How much `pay` still sends to this address now.
    function leftToday(address safe, address token, address to) public view returns (uint256) {
        uint256 day = _left(safe, token, address(0), limitOf[safe][token].perDay);
        uint256 payee = _left(safe, token, to, _capNow(safe, token, to));
        return day < payee ? day : payee;
    }

    // ── Inside ──────────────────────────────────────────────────────────────

    function _owned(address safe) private returns (Account storage a) {
        a = _accounts[safe];
        if (msg.sender != a.owner) revert NotYours();
        _alive(a);
    }

    function _alive(Account storage a) private {
        (a.lastSeen, a.heirFrom) = (uint48(block.timestamp), 0);
    }

    /// The first call asks and gets false, the same call after the wait gets true, once. `from`: what it was asked on top of.
    function _waited(Account storage a, address safe, bytes32 from) private returns (bool) {
        if (recovering(safe)) revert NotAllowed();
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

    function _name(Account storage a, address safe, address newOwner, uint256 from, bool byGuardians) private {
        if (newOwner == address(0) || newOwner == a.owner || newOwner == a.daily || newOwner == safe) revert NotAllowed();
        (a.next, a.nextFrom, a.byGuardians) = (newOwner, uint48(from), byGuardians);
        emit OwnerNamed(safe, newOwner, from, byGuardians);
    }

    /// The limits and what was spent today stay: they allow nobody anything without a key, and every old key is out.
    function _change(Account storage a, address safe, address to) private {
        emit OwnerChanged(safe, a.owner, to);
        ++a.round;
        (a.owner, a.daily, a.next, a.nextFrom) = (to, address(0), address(0), 0);
        _alive(a);
        _held[to].push(safe);
    }

    function _setLimit(address safe, address token, Limit memory limit) private {
        limitOf[safe][token] = limit;
        emit LimitSet(safe, token, limit.perDay, limit.perPayee);
    }

    function _setDaily(Account storage a, address safe, address daily) private {
        if (daily != address(0) && (daily == a.owner || daily == a.heir || daily == safe || _isGuardian(a, daily))) revert NotAllowed();
        a.daily = daily;
        emit DailySet(safe, daily);
    }

    /// None at all, or three to ten of which two or more are needed and never all: one alone can neither take the account nor block the others.
    function _setGuardians(Account storage a, address safe, address[] calldata guardians, uint8 threshold) private {
        uint256 many = guardians.length;
        if (many != 0 || threshold != 0) {
            if (many > MAX_GUARDIANS || threshold < 2 || threshold >= many) revert NotAllowed();
        }
        address last;
        for (uint256 i; i < many; ++i) {
            address one = guardians[i];
            if (one <= last || one == a.owner || one == a.daily || one == safe) revert NotAllowed();
            last = one;
        }
        (a.guardians, a.threshold) = (guardians, threshold);
        emit GuardiansSet(safe, guardians, threshold);
    }

    function _setHeir(Account storage a, address safe, address heir, uint32 silence) private {
        if (heir != address(0) && (heir == a.owner || heir == a.daily || heir == safe || silence < minSilence)) revert NotAllowed();
        (a.heir, a.silence) = (heir, silence);
        emit HeirSet(safe, heir, silence);
    }

    function _isGuardian(Account storage a, address who) private view returns (bool) {
        for (uint256 i; i < a.guardians.length; ++i) {
            if (a.guardians[i] == who) return true;
        }
        return false;
    }

    function _capNow(address safe, address token, address payee) private view returns (uint256) {
        Cap memory cap = capOf[safe][token][payee];
        return cap.set ? cap.perDay : limitOf[safe][token].perPayee;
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
