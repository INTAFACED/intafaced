// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SLHDSA} from "./slhdsa/SLHDSA.sol";

/**
 * Checks one SLH-DSA-SHA2-128s signature (FIPS 205, pure, empty context) over a message, for a 32-byte public key. It
 * holds nothing and has no settings: an account names it once, when it is made, and nobody can swap it afterwards.
 * The verifier is SKALE Labs' slhdsa-solidity (MIT, unaudited), copied unchanged into ./slhdsa.
 */
contract PqSignatureVerifier {
    /// The library's id for SLH-DSA-SHA2-128s.
    uint256 private constant SHA2_128S = 0;

    function verify(bytes32 publicKey, bytes calldata message, bytes calldata signature) external view returns (bool) {
        return SLHDSA.verify(SHA2_128S, abi.encodePacked(publicKey), message, signature);
    }
}

/// Hyperliquid's CoreWriter: a HyperEVM contract's way to act on its own HyperCore account.
interface ICoreWriter {
    function sendRawAction(bytes calldata data) external;
}

/// The two calls the account makes on the venue's USDC token on this HyperEVM.
interface IEvmUsdc {
    function transfer(address to, uint256 value) external returns (bool);
    function balanceOf(address owner) external view returns (uint256);
}

/**
 * A person's post-quantum account (J-wallet-27): a contract that is theirs alone. It has no admin, no upgrade and no
 * recovery key held by anyone else. It records the person's wallet and the two post-quantum public keys (SLH-DSA-SHA2-128s,
 * 32 bytes each) their two passkeys derive; neither key is ever on a server, and nothing here can change either but
 * remove it, with the other's signature.
 *
 * Its venue account is the HyperCore account at this contract's address. What it does there so far is approve a trading
 * key (CoreWriter action 9, "add API wallet"), and only with a post-quantum signature from one of the two keys over the
 * key, its name (which carries its expiry), this chain, this contract, the next nonce and a deadline. A trading key places
 * and cancels orders; the venue refuses it every withdrawal and transfer.
 *
 * It keeps the person's withdrawal addresses (J-wallet-27 #5): the only places money will ever leave to. An address is
 * added, or cancelled, only with a post-quantum signature over it, and becomes usable only once `addressDelay` has passed
 * after it was added, so an address slipped in by a compromised page can be seen and cancelled before it can receive
 * anything. The delay is the factory's, fixed when the factory is made; the factory refuses less than 48 hours off a TEST chain.
 *
 * It sends money out (J-wallet-27 #6) only as the venue's USDC, only to a listed address whose wait is over, only within
 * the day's limit (`dayLimit`, the factory's, fixed for good; a UTC day by chain time), and only with a post-quantum
 * signature over the address, the amount, this chain, this contract, the next nonce and a deadline. The send is CoreWriter
 * action 6 (spot send) from this contract's venue account; HyperCore takes or refuses it after this block, silently, so the
 * venue's own record says whether it went, never this receipt. Nothing else moves money: vault, staking and builder-fee
 * actions are not in this contract at all.
 *
 * Its HyperEVM side (J-wallet-27 #9) is this same address on the HyperEVM, holding the venue's USDC token there (`evmUsdc`).
 * Money reaches it only from the account's own venue account: a spot send to the USDC system address
 * (`USDC_SYSTEM_ADDRESS`), which HyperCore credits to the sender's own address on the HyperEVM; that move keeps the money the
 * person's and is not counted in the day's limit, but still needs a post-quantum signature over the amount. Money leaves the
 * HyperEVM side only as `withdraw` leaves the venue: to a listed address whose wait is over, within the same day's limit,
 * with a post-quantum signature over the address and the amount. Whatever the HyperEVM side holds, however it got there, can
 * leave that way, so nothing there is stuck. Every amount is counted in the venue's 8-decimal wei; one the token's own
 * decimals can't carry whole is refused, so nothing is lost to rounding.
 *
 * Either passkey can be removed (J-wallet-27 #8), only with a post-quantum signature from the other one over the removed key:
 * a lost device's passkey is taken off the account by the passkey still in the person's hand, and never by itself, so one
 * key always remains. A removed key's signature counts for nothing from then on. Nothing adds a key: the account keeps the
 * two it was made with, less any removed.
 *
 * The relayer that pays the gas can submit only what the person signed: a changed field fails the signature, a used nonce
 * fails the count, a late one the deadline.
 */
contract PqAccount {
    /// Hyperliquid's CoreWriter, at the same address on every HyperEVM.
    ICoreWriter public constant CORE_WRITER = ICoreWriter(0x3333333333333333333333333333333333333333);
    /// CoreWriter's encoding version, and the action that adds an API wallet: (address wallet, string name).
    uint8 private constant ACTION_VERSION = 1;
    uint24 private constant ADD_API_WALLET = 9;
    /// CoreWriter's spot send: (address destination, uint64 token, uint64 wei).
    uint24 private constant SPOT_SEND = 6;
    /// The venue's USDC: token 0 on HyperCore, counted in wei of 8 decimals.
    uint64 public constant USDC_TOKEN = 0;
    /// HyperCore's system address for token 0: a spot send to it moves USDC to the sender's own address on the HyperEVM.
    address public constant USDC_SYSTEM_ADDRESS = 0x2000000000000000000000000000000000000000;
    /// The venue's 8 decimals, which every amount here is counted in.
    uint8 private constant USDC_WEI_DECIMALS = 8;
    /// Names what the signature approves, so a signature over anything else never counts here.
    bytes32 public constant APPROVE_TRADING_KEY = keccak256("INTAFACED post-quantum account v1: approve trading key");
    /// The same for adding a withdrawal address, and for cancelling one.
    bytes32 public constant ADD_WITHDRAWAL_ADDRESS = keccak256("INTAFACED post-quantum account v1: add withdrawal address");
    bytes32 public constant CANCEL_WITHDRAWAL_ADDRESS = keccak256("INTAFACED post-quantum account v1: cancel withdrawal address");
    /// The same for sending money out to a withdrawal address.
    bytes32 public constant WITHDRAW = keccak256("INTAFACED post-quantum account v1: withdraw");
    /// The same for moving USDC from the venue account to the HyperEVM side, and for sending it out from there.
    bytes32 public constant MOVE_TO_EVM = keccak256("INTAFACED post-quantum account v1: move to HyperEVM");
    bytes32 public constant WITHDRAW_FROM_EVM = keccak256("INTAFACED post-quantum account v1: withdraw from HyperEVM");
    /// The same for removing one of the two passkeys.
    bytes32 public constant REMOVE_PASSKEY = keccak256("INTAFACED post-quantum account v1: remove passkey");

    /// The person's own wallet: it made this account, from its signature over both keys.
    address public immutable owner;
    /// The first passkey's post-quantum public key; 0 once removed.
    bytes32 public mainKey;
    /// The backup passkey's post-quantum public key; 0 once removed.
    bytes32 public backupKey;
    /// The signature checker this account was made with.
    PqSignatureVerifier public immutable verifier;
    /// How long a new withdrawal address waits before it is usable, in seconds: the factory's, fixed for good.
    uint256 public immutable addressDelay;
    /// The most USDC that may leave in one UTC day (chain time), in the venue's 8-decimal wei: the factory's, fixed for good.
    uint256 public immutable dayLimit;
    /// The venue's USDC token on this HyperEVM, and its decimals (at most 8): the factory's, fixed for good.
    IEvmUsdc public immutable evmUsdc;
    uint8 public immutable evmUsdcDecimals;
    /// How many signed actions this account has taken: each signature names the next one, so none is used twice.
    uint256 public nonce;
    /// When each withdrawal address becomes usable (chain seconds); 0 for an address not on the list.
    mapping(address to => uint256 at) public usableAt;
    /// The withdrawal addresses, in no promised order.
    address[] private withdrawalList;
    /// What has been sent out on each UTC day (chain seconds / 1 days), in the venue's 8-decimal wei.
    mapping(uint256 day => uint256 sent) public sentOn;

    event TradingKeyApproved(address indexed key, string name, uint256 nonce, bool byBackup);
    event WithdrawalAddressAdded(address indexed to, uint256 usableAt, uint256 nonce, bool byBackup);
    event WithdrawalAddressCancelled(address indexed to, uint256 nonce, bool byBackup);
    event Withdrawn(address indexed to, uint64 amount, uint256 nonce, bool byBackup);
    event PasskeyRemoved(bytes32 indexed key, bool wasBackup, uint256 nonce);
    event MovedToEvm(uint64 amount, uint256 nonce, bool byBackup);
    event WithdrawnFromEvm(address indexed to, uint64 amount, uint256 nonce, bool byBackup);

    error AddressWaiting();
    error AlreadyListed();
    error Expired();
    error NoAddress();
    error NoAmount();
    error NoKey();
    error NotListed();
    error NotPqSignature();
    error NotWholeUnits();
    error OverDayLimit();
    error PasskeyGone();
    error TransferFailed();

    constructor(
        address owner_,
        bytes32 mainKey_,
        bytes32 backupKey_,
        PqSignatureVerifier verifier_,
        uint256 addressDelay_,
        uint256 dayLimit_,
        IEvmUsdc evmUsdc_,
        uint8 evmUsdcDecimals_
    ) {
        owner = owner_;
        mainKey = mainKey_;
        backupKey = backupKey_;
        verifier = verifier_;
        addressDelay = addressDelay_;
        dayLimit = dayLimit_;
        evmUsdc = evmUsdc_;
        evmUsdcDecimals = evmUsdcDecimals_;
    }

    /// Checks one post-quantum signature over `digest` and spends the nonce it named; refuses a late one first.
    function spend(bytes32 digest, uint256 used, uint256 deadline, bool byBackup, bytes calldata signature) private {
        if (block.timestamp > deadline) revert Expired();
        bytes32 key = byBackup ? backupKey : mainKey;
        if (key == 0) revert PasskeyGone();
        if (!verifier.verify(key, abi.encodePacked(digest), signature)) revert NotPqSignature();
        nonce = used + 1;
    }

    /// What a passkey signs to approve `key` under `name`: 32 bytes, recomputed by the signing page before it signs.
    function approveTradingKeyDigest(address key, string calldata name, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(APPROVE_TRADING_KEY, block.chainid, address(this), key, keccak256(bytes(name)), nonce_, deadline)
        );
    }

    /**
     * Approves `key` as this account's trading key on the venue, under `name` (`<name> valid_until <ms>` carries its
     * expiry). A key approved under a name the account already uses replaces the one before it, as the venue does.
     */
    function approveTradingKey(address key, string calldata name, uint256 deadline, bool byBackup, bytes calldata signature)
        external
    {
        if (key == address(0)) revert NoKey();
        uint256 used = nonce;
        spend(approveTradingKeyDigest(key, name, used, deadline), used, deadline, byBackup, signature);
        CORE_WRITER.sendRawAction(abi.encodePacked(ACTION_VERSION, ADD_API_WALLET, abi.encode(key, name)));
        emit TradingKeyApproved(key, name, used, byBackup);
    }

    /// What a passkey signs to add (`action` ADD_WITHDRAWAL_ADDRESS) or cancel (CANCEL_WITHDRAWAL_ADDRESS) the address `to`.
    function withdrawalAddressDigest(bytes32 action, address to, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(action, block.chainid, address(this), to, nonce_, deadline));
    }

    /// Adds `to` to the withdrawal addresses; it becomes usable `addressDelay` seconds from now, and not before.
    function addWithdrawalAddress(address to, uint256 deadline, bool byBackup, bytes calldata signature) external {
        if (to == address(0) || to == address(this)) revert NoAddress();
        if (usableAt[to] != 0) revert AlreadyListed();
        uint256 used = nonce;
        spend(withdrawalAddressDigest(ADD_WITHDRAWAL_ADDRESS, to, used, deadline), used, deadline, byBackup, signature);
        uint256 at = block.timestamp + addressDelay;
        usableAt[to] = at;
        withdrawalList.push(to);
        emit WithdrawalAddressAdded(to, at, used, byBackup);
    }

    /// Takes `to` off the withdrawal addresses, whether or not its wait is over.
    function cancelWithdrawalAddress(address to, uint256 deadline, bool byBackup, bytes calldata signature) external {
        if (usableAt[to] == 0) revert NotListed();
        uint256 used = nonce;
        spend(withdrawalAddressDigest(CANCEL_WITHDRAWAL_ADDRESS, to, used, deadline), used, deadline, byBackup, signature);
        delete usableAt[to];
        uint256 last = withdrawalList.length - 1;
        for (uint256 i = 0; i <= last; i++) {
            if (withdrawalList[i] == to) {
                withdrawalList[i] = withdrawalList[last];
                withdrawalList.pop();
                break;
            }
        }
        emit WithdrawalAddressCancelled(to, used, byBackup);
    }

    /// What a passkey signs to send `amount` (8-decimal wei) of the venue's USDC to the withdrawal address `to`.
    function withdrawDigest(address to, uint64 amount, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(WITHDRAW, block.chainid, address(this), to, amount, nonce_, deadline));
    }

    /// What may still leave today (chain time), in the venue's 8-decimal wei.
    function leftToday() external view returns (uint256) {
        uint256 sent = sentOn[block.timestamp / 1 days];
        return sent >= dayLimit ? 0 : dayLimit - sent;
    }

    /**
     * Sends `amount` (8-decimal wei) of the venue's USDC from this contract's venue account to `to`: a listed address whose
     * wait is over, within what is left of the day's limit. The refusals that need no signature run first.
     */
    function withdraw(address to, uint64 amount, uint256 deadline, bool byBackup, bytes calldata signature) external {
        uint256 used = nonce;
        countOut(to, amount, withdrawDigest(to, amount, used, deadline), deadline, byBackup, signature);
        CORE_WRITER.sendRawAction(abi.encodePacked(ACTION_VERSION, SPOT_SEND, abi.encode(to, USDC_TOKEN, amount)));
        emit Withdrawn(to, amount, used, byBackup);
    }

    /**
     * Every send out's own checks, in this order: a listed address whose wait is over, a positive amount within what is
     * left today; then the signature over `digest`, which spends the nonce; then the day's count.
     */
    function countOut(address to, uint64 amount, bytes32 digest, uint256 deadline, bool byBackup, bytes calldata signature)
        private
    {
        uint256 at = usableAt[to];
        if (at == 0) revert NotListed();
        if (block.timestamp < at) revert AddressWaiting();
        if (amount == 0) revert NoAmount();
        uint256 day = block.timestamp / 1 days;
        uint256 sent = sentOn[day] + amount;
        if (sent > dayLimit) revert OverDayLimit();
        spend(digest, nonce, deadline, byBackup, signature);
        sentOn[day] = sent;
    }

    /// `amount` (8-decimal wei) in the HyperEVM token's own units; refused unless it is a positive whole number of them.
    function evmUnits(uint64 amount) private view returns (uint256 units) {
        if (amount == 0) revert NoAmount();
        uint256 step = 10 ** (USDC_WEI_DECIMALS - evmUsdcDecimals);
        if (amount % step != 0) revert NotWholeUnits();
        units = amount / step;
    }

    /// What a passkey signs to move `amount` (8-decimal wei) of USDC from the venue account to the HyperEVM side.
    function moveToEvmDigest(uint64 amount, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(MOVE_TO_EVM, block.chainid, address(this), amount, nonce_, deadline));
    }

    /**
     * Moves `amount` (8-decimal wei) of USDC from this contract's venue account to its own address on the HyperEVM: a spot
     * send to the USDC system address. The money stays the person's, so the day's limit is not counted. HyperCore takes or
     * refuses it after this block, silently: the venue's record and the token's balance here say whether it went.
     */
    function moveToEvm(uint64 amount, uint256 deadline, bool byBackup, bytes calldata signature) external {
        evmUnits(amount);
        uint256 used = nonce;
        spend(moveToEvmDigest(amount, used, deadline), used, deadline, byBackup, signature);
        CORE_WRITER.sendRawAction(
            abi.encodePacked(ACTION_VERSION, SPOT_SEND, abi.encode(USDC_SYSTEM_ADDRESS, USDC_TOKEN, amount))
        );
        emit MovedToEvm(amount, used, byBackup);
    }

    /// What a passkey signs to send `amount` (8-decimal wei) of USDC from the HyperEVM side to the withdrawal address `to`.
    function withdrawFromEvmDigest(address to, uint64 amount, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(WITHDRAW_FROM_EVM, block.chainid, address(this), to, amount, nonce_, deadline));
    }

    /**
     * Sends `amount` (8-decimal wei) of the HyperEVM side's USDC to `to`, as `withdraw` sends from the venue: a listed address
     * whose wait is over, within what is left of the same day's limit. The token moves in this transaction, or nothing does.
     */
    function withdrawFromEvm(address to, uint64 amount, uint256 deadline, bool byBackup, bytes calldata signature) external {
        uint256 used = nonce;
        countOut(to, amount, withdrawFromEvmDigest(to, amount, used, deadline), deadline, byBackup, signature);
        uint256 units = evmUnits(amount);
        if (!evmUsdc.transfer(to, units)) revert TransferFailed();
        emit WithdrawnFromEvm(to, amount, used, byBackup);
    }

    /// What the HyperEVM side holds, in the venue's 8-decimal wei.
    function evmBalance() external view returns (uint256) {
        return evmUsdc.balanceOf(address(this)) * 10 ** (USDC_WEI_DECIMALS - evmUsdcDecimals);
    }

    /// What the other passkey signs to remove `key`, the account's backup key when `backup`, else its main key.
    function removePasskeyDigest(bytes32 key, bool backup, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(REMOVE_PASSKEY, block.chainid, address(this), key, backup, nonce_, deadline));
    }

    /**
     * Removes one of the two passkeys (the backup's when `backup`), with a signature from the other one: never by itself,
     * and never the last, since a removed key signs nothing. Its signatures count for nothing from then on.
     */
    function removePasskey(bool backup, uint256 deadline, bytes calldata signature) external {
        bytes32 key = backup ? backupKey : mainKey;
        if (key == 0) revert PasskeyGone();
        uint256 used = nonce;
        spend(removePasskeyDigest(key, backup, used, deadline), used, deadline, !backup, signature);
        if (backup) delete backupKey;
        else delete mainKey;
        emit PasskeyRemoved(key, backup, used);
    }

    /// Every withdrawal address, and when each becomes usable (chain seconds).
    function withdrawalAddresses() external view returns (address[] memory addresses, uint256[] memory usableAts) {
        addresses = withdrawalList;
        usableAts = new uint256[](addresses.length);
        for (uint256 i = 0; i < addresses.length; i++) usableAts[i] = usableAt[addresses[i]];
    }
}

/**
 * Makes one PqAccount per wallet, from that wallet's own EIP-712 signature over both keys. Anyone may send the
 * transaction and pay its gas; nobody but the wallet's owner can choose the keys. No admin, no settings, no funds.
 */
contract PqAccountFactory {
    bytes32 private constant TURN_ON_TYPEHASH = keccak256("TurnOn(address owner,bytes32 mainKey,bytes32 backupKey,uint256 deadline)");
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// The shortest wait a factory may give new withdrawal addresses on any network a person uses (J-wallet-27): held
    /// here, so no deploy can set less.
    uint256 public constant MIN_ADDRESS_DELAY = 48 hours;
    /// The shortest wait on a TEST chain alone, where a journey cannot wait two days.
    uint256 public constant MIN_TEST_ADDRESS_DELAY = 1 minutes;
    /// The TEST chains: CI's anvil (31337) and the local stack's anvil (84532, the app's network id; also Base Sepolia,
    /// a test network with no real funds). Every other chain, HyperEVM's included, takes the 48 hours.
    uint256 private constant CI_TEST_CHAIN = 31337;
    uint256 private constant LOCAL_TEST_CHAIN = 84532;

    /// The signature checker every account made here uses, fixed when the factory is made.
    PqSignatureVerifier public immutable verifier;
    /// How long every account made here makes a new withdrawal address wait, in seconds.
    uint256 public immutable addressDelay;
    /// The most USDC every account made here sends out in one UTC day, in the venue's 8-decimal wei.
    uint256 public immutable dayLimit;
    /// The venue's USDC token on this HyperEVM, and its decimals, for every account made here.
    IEvmUsdc public immutable evmUsdc;
    uint8 public immutable evmUsdcDecimals;
    mapping(address owner => PqAccount account) public accountOf;
    /// True for an account this factory made: a relayer sends calls only to these.
    mapping(address account => bool) public made;

    event TurnedOn(address indexed owner, address account, bytes32 mainKey, bytes32 backupKey);

    error AlreadyOn();
    error BackupKeyMissing();
    error Expired();
    error NotOwnerSignature();
    error DelayTooShort();
    error NoDayLimit();
    error NoEvmUsdc();

    /// A day's limit of 0 is a blank one: refused, so no factory makes accounts that can never send, or reads one as no limit.
    /// A blank HyperEVM token, or one with more decimals than the venue's 8, is refused: its side could not be counted whole.
    constructor(
        PqSignatureVerifier verifier_,
        uint256 addressDelay_,
        uint256 dayLimit_,
        IEvmUsdc evmUsdc_,
        uint8 evmUsdcDecimals_
    ) {
        if (addressDelay_ < minAddressDelay()) revert DelayTooShort();
        if (dayLimit_ == 0) revert NoDayLimit();
        if (address(evmUsdc_) == address(0) || evmUsdcDecimals_ > 8) revert NoEvmUsdc();
        verifier = verifier_;
        addressDelay = addressDelay_;
        dayLimit = dayLimit_;
        evmUsdc = evmUsdc_;
        evmUsdcDecimals = evmUsdcDecimals_;
    }

    /// The shortest wait this chain allows: one minute on a TEST chain, 48 hours on every other.
    function minAddressDelay() public view returns (uint256) {
        bool test = block.chainid == CI_TEST_CHAIN || block.chainid == LOCAL_TEST_CHAIN;
        return test ? MIN_TEST_ADDRESS_DELAY : MIN_ADDRESS_DELAY;
    }

    /// Read at every call, so a chain that forks never honours the other fork's signatures.
    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("INTAFACED post-quantum account"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function turnOn(address owner, bytes32 mainKey, bytes32 backupKey, uint256 deadline, bytes32 r, bytes32 s, uint8 v)
        external
        returns (PqAccount account)
    {
        if (address(accountOf[owner]) != address(0)) revert AlreadyOn();
        if (mainKey == 0 || backupKey == 0 || mainKey == backupKey) revert BackupKeyMissing();
        if (block.timestamp > deadline) revert Expired();
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01", domainSeparator(), keccak256(abi.encode(TURN_ON_TYPEHASH, owner, mainKey, backupKey, deadline))
            )
        );
        if (owner == address(0) || uint256(s) > HALF_ORDER || ecrecover(digest, v, r, s) != owner) revert NotOwnerSignature();
        account = new PqAccount(owner, mainKey, backupKey, verifier, addressDelay, dayLimit, evmUsdc, evmUsdcDecimals);
        accountOf[owner] = account;
        made[address(account)] = true;
        emit TurnedOn(owner, address(account), mainKey, backupKey);
    }
}
