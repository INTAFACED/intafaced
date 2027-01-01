// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC1271} from "./LinkVault.sol";

/// The parts of Circle's USDC (FiatTokenV2_2) that a shared card uses.
interface IAllowedDollars {
    function allowance(address owner, address spender) external view returns (uint256);
    function permit(address owner, address spender, uint256 value, uint256 deadline, bytes calldata signature) external;
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// The parts of `PayOnce` that a shared card uses.
interface IPayments {
    struct Terms {
        address payer;
        address partner;
        address guard;
        uint256 amount;
        uint256 ours;
        bytes32 purpose;
        uint256 until;
    }

    function token() external view returns (address);
    function idOf(Terms calldata t) external view returns (bytes32);
    function open(Terms calldata t, uint256 validBefore, bytes calldata signature, bytes calldata proof) external returns (bytes32);
}

/**
 * Two cards beside the everyday one (`WalletCard`), asked by the same payment contract.
 *
 * - For one purchase: its owner holds it. The first payment ends it, whatever it cost, and the payment contract takes the dollars with the owner's
 *   own signature, as always.
 * - Shared: somebody else holds it. Up to `limit` a day they pay out of the owner's wallet by themselves. Above that, the owner signs for that one payment.
 *   The owner has allowed this contract, in USDC itself, to take dollars. It takes them in `pay` alone, and in the same transaction they are at the shop.
 *
 * An ended card never opens again. No dollars stay here, and nobody can change, pause or upgrade this.
 */
contract MoreCards {
    error InvalidTerms();
    error WrongVersion();
    error WrongSignature();
    error Expired();
    error Over();
    error OverLimit();
    error NotAllowed();
    error PaymentContractOnly();
    error OneAtATime();

    struct Terms {
        address owner;
        bytes32 slot;
        /// The owner: for one purchase. Anybody else: shared with them.
        address holder;
        /// The most the one purchase may cost, or the most a day without asking.
        uint128 limit;
        uint64 version;
        uint64 deadline;
    }

    struct Card {
        address owner;
        uint64 version;
        bool over;
        address holder;
        uint64 day;
        uint128 limit;
        /// Without asking, on `day`.
        uint128 spent;
    }

    struct Proof {
        bytes32 cardId;
        uint64 deadline;
        bytes signature;
        /// The owner's yes to this one payment. Empty: nobody was asked.
        bytes approval;
    }

    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant TERMS =
        keccak256("CardTerms(address owner,bytes32 slot,address holder,uint128 limit,uint64 version,uint64 deadline)");
    bytes32 private constant END = keccak256("EndCard(bytes32 cardId)");
    bytes32 private constant PAYMENT = keccak256("CardPayment(bytes32 cardId,bytes32 paymentId,address to,uint256 amount,uint64 deadline)");
    bytes32 private constant APPROVAL =
        keccak256("ApproveCardPayment(bytes32 cardId,bytes32 paymentId,address to,uint256 amount,uint64 deadline)");

    IPayments public immutable payments;
    IAllowedDollars public immutable token;
    mapping(bytes32 => Card) private cards;
    /// The payment that `pay` is making right now.
    bytes32 private paying;

    event Changed(bytes32 indexed cardId, address indexed owner, address indexed holder, uint64 version, uint128 limit);
    event Ended(bytes32 indexed cardId, address indexed owner);
    /// The same as of `WalletCard`.
    event Accepted(bytes32 indexed paymentId, bytes32 indexed cardId, address indexed to, uint256 amount);

    constructor(IPayments payments_) {
        payments = payments_;
        token = IAllowedDollars(payments_.token());
    }

    /// An ordinary wallet, or one that is a contract.
    function signedBy(address signer, bytes32 hash, bytes memory signature) private view returns (bool) {
        if (signature.length == 65) {
            bytes32 r;
            bytes32 s;
            assembly ("memory-safe") {
                r := mload(add(signature, 32))
                s := mload(add(signature, 64))
            }
            if (uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0 &&
                ecrecover(hash, uint8(signature[64]), r, s) == signer) return true;
        }
        if (signer.code.length == 0) return false;
        (bool ok, bytes memory answer) = signer.staticcall(abi.encodeCall(IERC1271.isValidSignature, (hash, signature)));
        return ok && answer.length >= 32 && bytes32(answer) == bytes32(IERC1271.isValidSignature.selector);
    }

    function _typed(bytes32 words) private view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN, keccak256("MoreCards"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked(hex"1901", domain, words));
    }

    function idOf(address owner, bytes32 slot) public pure returns (bytes32) {
        return keccak256(abi.encode(owner, slot));
    }

    function read(bytes32 cardId) external view returns (Card memory card) {
        card = cards[cardId];
        if (card.day != block.timestamp / 1 days) card.spent = 0;
    }

    function termsDigest(Terms calldata terms) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(TERMS, terms)));
    }

    /// Version zero makes the card. After that only the limit of a shared one can change: who holds it is fixed, and a card for one purchase is as it is.
    function set(Terms calldata terms, bytes calldata signature) public returns (bytes32 id) {
        if (terms.owner == address(0) || terms.holder == address(0) || terms.limit == 0 || terms.slot == bytes32(0)) revert InvalidTerms();
        if (block.timestamp >= terms.deadline) revert Expired();
        id = idOf(terms.owner, terms.slot);
        Card storage card = cards[id];
        if (card.over) revert Over();
        if (card.version != terms.version) revert WrongVersion();
        if (terms.version != 0 && (card.holder != terms.holder || terms.holder == terms.owner)) revert InvalidTerms();
        if (!signedBy(terms.owner, termsDigest(terms), signature)) revert WrongSignature();
        card.owner = terms.owner;
        card.holder = terms.holder;
        card.limit = terms.limit;
        emit Changed(id, terms.owner, terms.holder, ++card.version, terms.limit);
    }

    /// The same, with the owner's leave in USDC for what shared cards pay. Somebody may have brought that leave alone already, so only what is allowed
    /// afterwards counts.
    function share(Terms calldata terms, bytes calldata signature, uint256 value, uint256 until, bytes calldata leave)
        external
        returns (bytes32)
    {
        try token.permit(terms.owner, address(this), value, until, leave) {} catch {}
        if (token.allowance(terms.owner, address(this)) < terms.limit) revert NotAllowed();
        return set(terms, signature);
    }

    /// Without an end of its own: it can only ever end this one card, so whoever keeps it can stop the card when the owner can't sign. It also keeps out
    /// a card that was signed and isn't made yet.
    function endDigest(bytes32 cardId) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(END, cardId)));
    }

    function end(address owner, bytes32 slot, bytes calldata signature) external {
        bytes32 id = idOf(owner, slot);
        if (owner == address(0) || !signedBy(owner, endDigest(id), signature)) revert WrongSignature();
        if (cards[id].over) return;
        cards[id].over = true;
        emit Ended(id, owner);
    }

    function paymentDigest(bytes32 cardId, bytes32 paymentId, address to, uint256 amount, uint64 deadline) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(PAYMENT, cardId, paymentId, to, amount, deadline)));
    }

    function approvalDigest(bytes32 cardId, bytes32 paymentId, address to, uint256 amount, uint64 deadline) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(APPROVAL, cardId, paymentId, to, amount, deadline)));
    }

    /// A payment with a shared card. The dollars go from the owner through the holder's wallet into the payment contract and to the shop, or none of it
    /// happens. Nothing may wait there (`until`): what came back would come back to the holder.
    function pay(IPayments.Terms calldata t, uint256 validBefore, bytes calldata signature, bytes calldata proof) external {
        if (paying != bytes32(0)) revert OneAtATime();
        Card storage card = cards[abi.decode(proof, (Proof)).cardId];
        (address owner, address holder) = (card.owner, card.holder);
        if (holder == owner || t.payer != holder || t.guard != address(this) || t.until != 0) revert InvalidTerms();
        paying = payments.idOf(t);
        if (!token.transferFrom(owner, holder, t.amount)) revert NotAllowed();
        payments.open(t, validBefore, signature, proof);
        paying = bytes32(0);
    }

    /// Asked by the payment contract in the middle of a payment. A no undoes all of it.
    function spend(bytes32 paymentId, address to, uint256 amount, bytes calldata proof) external returns (address) {
        if (msg.sender != address(payments)) revert PaymentContractOnly();
        Proof memory p = abi.decode(proof, (Proof));
        Card storage card = cards[p.cardId];
        (address owner, address holder) = (card.owner, card.holder);
        if (owner == address(0) || to == address(0) || to == owner || to == holder || amount == 0) revert InvalidTerms();
        if (card.over) revert Over();
        if (block.timestamp >= p.deadline) revert Expired();
        if (!signedBy(holder, paymentDigest(p.cardId, paymentId, to, amount, p.deadline), p.signature)) revert WrongSignature();
        if (holder == owner) {
            if (amount > card.limit) revert OverLimit();
            card.over = true;
            emit Ended(p.cardId, owner);
        } else {
            // Any other way in, the holder's own dollars would have paid.
            if (paying != paymentId) revert NotAllowed();
            if (p.approval.length != 0) {
                if (!signedBy(owner, approvalDigest(p.cardId, paymentId, to, amount, p.deadline), p.approval)) revert WrongSignature();
            } else {
                uint64 today = uint64(block.timestamp / 1 days);
                uint256 spent = (card.day == today ? card.spent : 0) + amount;
                if (spent > card.limit) revert OverLimit();
                (card.day, card.spent) = (today, uint128(spent));
            }
        }
        emit Accepted(paymentId, p.cardId, to, amount);
        return holder;
    }
}
