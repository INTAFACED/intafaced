// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * A person's post-quantum account (J-wallet-27): a contract that is theirs alone. It has no admin, no upgrade and no
 * recovery key held by anyone else. It records the person's wallet and the two post-quantum public keys (SLH-DSA-SHA2-128s,
 * 32 bytes each) their two passkeys derive; neither key is ever on a server, and nothing here can change either.
 *
 * This version moves nothing: it has no function that sends value or calls another contract.
 */
contract PqAccount {
    /// The person's own wallet: the classical half of every approval.
    address public immutable owner;
    /// The first passkey's post-quantum public key.
    bytes32 public immutable mainKey;
    /// The backup passkey's post-quantum public key.
    bytes32 public immutable backupKey;

    constructor(address owner_, bytes32 mainKey_, bytes32 backupKey_) {
        owner = owner_;
        mainKey = mainKey_;
        backupKey = backupKey_;
    }
}

/**
 * Makes one PqAccount per wallet, from that wallet's own EIP-712 signature over both keys. Anyone may send the
 * transaction and pay its gas; nobody but the wallet's owner can choose the keys. No admin, no settings, no funds.
 */
contract PqAccountFactory {
    bytes32 private constant TURN_ON_TYPEHASH = keccak256("TurnOn(address owner,bytes32 mainKey,bytes32 backupKey,uint256 deadline)");
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    mapping(address owner => PqAccount account) public accountOf;

    event TurnedOn(address indexed owner, address account, bytes32 mainKey, bytes32 backupKey);

    error AlreadyOn();
    error BackupKeyMissing();
    error Expired();
    error NotOwnerSignature();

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
        account = new PqAccount(owner, mainKey, backupKey);
        accountOf[owner] = account;
        emit TurnedOn(owner, address(account), mainKey, backupKey);
    }
}
