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

/**
 * A person's post-quantum account (J-wallet-27): a contract that is theirs alone. It has no admin, no upgrade and no
 * recovery key held by anyone else. It records the person's wallet and the two post-quantum public keys (SLH-DSA-SHA2-128s,
 * 32 bytes each) their two passkeys derive; neither key is ever on a server, and nothing here can change either.
 *
 * Its venue account is the HyperCore account at this contract's address. The one thing it does there so far is approve a
 * trading key (CoreWriter action 9, "add API wallet"), and only with a post-quantum signature from one of the two keys over
 * the key, its name (which carries its expiry), this chain, this contract, the next nonce and a deadline. A trading key
 * places and cancels orders; the venue refuses it every withdrawal and transfer. The relayer that pays the gas can submit
 * only what the person signed: a changed field fails the signature, a used nonce fails the count, a late one the deadline.
 * Nothing here moves money.
 */
contract PqAccount {
    /// Hyperliquid's CoreWriter, at the same address on every HyperEVM.
    ICoreWriter public constant CORE_WRITER = ICoreWriter(0x3333333333333333333333333333333333333333);
    /// CoreWriter's encoding version, and the action that adds an API wallet: (address wallet, string name).
    uint8 private constant ACTION_VERSION = 1;
    uint24 private constant ADD_API_WALLET = 9;
    /// Names what the signature approves, so a signature over anything else never counts here.
    bytes32 public constant APPROVE_TRADING_KEY = keccak256("INTAFACED post-quantum account v1: approve trading key");

    /// The person's own wallet: it made this account, from its signature over both keys.
    address public immutable owner;
    /// The first passkey's post-quantum public key.
    bytes32 public immutable mainKey;
    /// The backup passkey's post-quantum public key.
    bytes32 public immutable backupKey;
    /// The signature checker this account was made with.
    PqSignatureVerifier public immutable verifier;
    /// How many signed actions this account has taken: each signature names the next one, so none is used twice.
    uint256 public nonce;

    event TradingKeyApproved(address indexed key, string name, uint256 nonce, bool byBackup);

    error Expired();
    error NoKey();
    error NotPqSignature();

    constructor(address owner_, bytes32 mainKey_, bytes32 backupKey_, PqSignatureVerifier verifier_) {
        owner = owner_;
        mainKey = mainKey_;
        backupKey = backupKey_;
        verifier = verifier_;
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
        if (block.timestamp > deadline) revert Expired();
        uint256 used = nonce;
        bytes32 digest = approveTradingKeyDigest(key, name, used, deadline);
        if (!verifier.verify(byBackup ? backupKey : mainKey, abi.encodePacked(digest), signature)) revert NotPqSignature();
        nonce = used + 1;
        CORE_WRITER.sendRawAction(abi.encodePacked(ACTION_VERSION, ADD_API_WALLET, abi.encode(key, name)));
        emit TradingKeyApproved(key, name, used, byBackup);
    }
}

/**
 * Makes one PqAccount per wallet, from that wallet's own EIP-712 signature over both keys. Anyone may send the
 * transaction and pay its gas; nobody but the wallet's owner can choose the keys. No admin, no settings, no funds.
 */
contract PqAccountFactory {
    bytes32 private constant TURN_ON_TYPEHASH = keccak256("TurnOn(address owner,bytes32 mainKey,bytes32 backupKey,uint256 deadline)");
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// The signature checker every account made here uses, fixed when the factory is made.
    PqSignatureVerifier public immutable verifier;
    mapping(address owner => PqAccount account) public accountOf;
    /// True for an account this factory made: a relayer sends calls only to these.
    mapping(address account => bool) public made;

    event TurnedOn(address indexed owner, address account, bytes32 mainKey, bytes32 backupKey);

    error AlreadyOn();
    error BackupKeyMissing();
    error Expired();
    error NotOwnerSignature();

    constructor(PqSignatureVerifier verifier_) {
        verifier = verifier_;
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
        account = new PqAccount(owner, mainKey, backupKey, verifier);
        accountOf[owner] = account;
        made[address(account)] = true;
        emit TurnedOn(owner, address(account), mainKey, backupKey);
    }
}
