// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// The parts of Circle's USDC (FiatTokenV2_2) this contract uses.
interface IUsdc {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes calldata signature
    ) external;
}

interface IERC1271 {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

/**
 * Holds the money of payment links until somebody claims it or it goes back to its sender. Nobody else can move it: there is no
 * owner, no pause and no upgrade. Anyone may submit any of the calls; what may happen is decided by signatures and the clock.
 *
 * A link is a one-time key that the sender's browser makes. Only its address (`claimKey`) is ever on the chain. Whoever has the link
 * has the key, and signs the address that is to be paid.
 *
 * USDC sent here with a plain transfer belongs to no link and cannot be taken out again.
 */
contract LinkVault {
    enum State {
        None,
        Open,
        Claimed,
        Returned
    }

    struct Link {
        address sender;
        uint64 expiresAt;
        State state;
        address claimKey;
        uint256 amount;
    }

    bytes32 private constant LINK_TYPEHASH =
        keccak256("Link(uint256 chainId,address vault,address sender,address claimKey,uint256 amount,uint256 expiresAt)");
    bytes32 private constant CLAIM_TYPEHASH = keccak256("Claim(bytes32 link,address to)");
    bytes32 private constant TAKE_BACK_TYPEHASH = keccak256("TakeBack(bytes32 link)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /// Half the order of the curve. Every signature has a second form above it, which anybody can work out and no wallet makes.
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    IUsdc public immutable token;
    /// The longest a link may stay open, in seconds. After that its money can always be sent back.
    uint256 public immutable maxLifetime;

    mapping(bytes32 id => Link) public links;
    /// The sum of all open links. The balance is never below it, except in the middle of `open`, before the money has come in.
    uint256 public openTotal;

    event Opened(bytes32 indexed id, address indexed sender, address indexed claimKey, uint256 amount, uint256 expiresAt);
    event Claimed(bytes32 indexed id, address indexed to, uint256 amount);
    event Returned(bytes32 indexed id, address indexed sender, uint256 amount);

    constructor(IUsdc token_, uint256 maxLifetime_) {
        require(address(token_).code.length > 0, "vault: no token");
        require(maxLifetime_ > 0 && maxLifetime_ <= 366 days, "vault: bad lifetime");
        token = token_;
        maxLifetime = maxLifetime_;
    }

    /// The link's id, which is also the nonce of the deposit: the sender's signature fits these terms and no others.
    function linkId(address sender, address claimKey, uint256 amount, uint256 expiresAt) public view returns (bytes32) {
        return keccak256(abi.encode(LINK_TYPEHASH, block.chainid, address(this), sender, claimKey, amount, expiresAt));
    }

    /// Takes the sender's USDC in. `signature` is theirs, over the token's own `ReceiveWithAuthorization` with the link id as nonce.
    function open(
        address sender,
        address claimKey,
        uint256 amount,
        uint256 expiresAt,
        uint256 validBefore,
        bytes calldata signature
    ) external returns (bytes32 id) {
        require(claimKey != address(0), "vault: no claim key");
        require(sender != address(this), "vault: bad sender");
        require(amount > 0, "vault: no amount");
        require(expiresAt > block.timestamp, "vault: link is over");
        require(expiresAt <= block.timestamp + maxLifetime, "vault: link lives too long");
        id = linkId(sender, claimKey, amount, expiresAt);
        require(links[id].state == State.None, "vault: link exists");
        links[id] = Link(sender, uint64(expiresAt), State.Open, claimKey, amount);
        openTotal += amount;
        uint256 before = token.balanceOf(address(this));
        token.receiveWithAuthorization(sender, address(this), amount, 0, validBefore, id, signature);
        require(token.balanceOf(address(this)) == before + amount, "vault: wrong amount came in");
        emit Opened(id, sender, claimKey, amount, expiresAt);
    }

    /// Pays the link to `to`, which the link's key has signed. A copied call can only pay the same address.
    function claim(bytes32 id, address to, bytes calldata signature) external {
        Link storage link = links[id];
        require(link.state == State.Open, "vault: link is not open");
        require(block.timestamp < link.expiresAt, "vault: link is over");
        require(to != address(0) && to != address(this) && to != address(token), "vault: bad recipient");
        require(recover(claimDigest(id, to), signature) == link.claimKey, "vault: wrong claim signature");
        link.state = State.Claimed;
        openTotal -= link.amount;
        require(token.transfer(to, link.amount), "vault: transfer failed");
        emit Claimed(id, to, link.amount);
    }

    /// Back to the sender at any time, on their signature. Works for contract wallets too (ERC-1271).
    function takeBack(bytes32 id, bytes calldata signature) external {
        Link storage link = links[id];
        require(link.state == State.Open, "vault: link is not open");
        require(signedBy(link.sender, takeBackDigest(id), signature), "vault: wrong sender signature");
        payBack(id, link);
    }

    /// Back to the sender: when they send this themselves, and by anyone once the link is over.
    function giveBack(bytes32 id) external {
        Link storage link = links[id];
        require(link.state == State.Open, "vault: link is not open");
        require(msg.sender == link.sender || block.timestamp >= link.expiresAt, "vault: link is not over");
        payBack(id, link);
    }

    function payBack(bytes32 id, Link storage link) private {
        link.state = State.Returned;
        openTotal -= link.amount;
        require(token.transfer(link.sender, link.amount), "vault: transfer failed");
        emit Returned(id, link.sender, link.amount);
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("Personal payment links"), keccak256("1"), block.chainid, address(this))
        );
    }

    function claimDigest(bytes32 id, address to) public view returns (bytes32) {
        return digest(keccak256(abi.encode(CLAIM_TYPEHASH, id, to)));
    }

    function takeBackDigest(bytes32 id) public view returns (bytes32) {
        return digest(keccak256(abi.encode(TAKE_BACK_TYPEHASH, id)));
    }

    function digest(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    /// Zero when the signature is not one. No link has the zero address as its key or sender.
    function recover(bytes32 hash, bytes calldata signature) private pure returns (address) {
        if (signature.length != 65 || uint256(bytes32(signature[32:64])) > HALF_ORDER) return address(0);
        return ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64]));
    }

    function signedBy(address signer, bytes32 hash, bytes calldata signature) private view returns (bool) {
        if (recover(hash, signature) == signer) return true;
        if (signer.code.length == 0) return false;
        (bool ok, bytes memory answer) = signer.staticcall(abi.encodeCall(IERC1271.isValidSignature, (hash, signature)));
        return ok && answer.length >= 32 && bytes32(answer) == bytes32(IERC1271.isValidSignature.selector);
    }
}
