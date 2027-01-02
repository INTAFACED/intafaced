// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AnyDay} from "./AnyDay.sol";
import {IERC1271} from "./LinkVault.sol";

/// Rules for a virtual card. Only the wallet payment contract can use a signature.
/// It consumes the till sale once across all methods, and settles or reverts in the same transaction.
contract WalletCard {
    using AnyDay for AnyDay.Paid;

    error InvalidTerms();
    error WrongVersion();
    error WrongSignature();
    error Expired();
    error Frozen();
    error OverLimit();
    error ConfirmationNeeded();
    error PaymentContractOnly();
    /// Nobody from outside has checked this contract, so it can't be made where dollars are worth something.
    error OnlyTestNetworks(uint256 chainId);

    struct Terms {
        address owner;
        bytes32 slot;
        address signer;
        uint128 perPayment;
        uint128 perDay;
        bool frozen;
        uint64 version;
        uint64 deadline;
    }

    struct Card {
        address owner;
        address signer;
        bool frozen;
        uint64 version;
        uint128 perPayment;
        uint128 perDay;
        /// Worked out by `read`, and kept in `paid` alone: what it paid in the last 24 hours, and from when on some of that fits again.
        uint128 spent;
        uint64 frees;
        uint32 withoutPin;
        uint128 sinceConfirmation;
    }

    struct Proof {
        bytes32 cardId;
        uint64 version;
        uint64 deadline;
        bytes signature;
        bytes confirmation;
    }

    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant TERMS = keccak256(
        "CardTerms(address owner,bytes32 slot,address signer,uint128 perPayment,uint128 perDay,bool frozen,uint64 version,uint64 deadline)"
    );
    bytes32 private constant PAYMENT = keccak256(
        "CardPayment(bytes32 cardId,uint64 version,bytes32 paymentId,address to,uint256 amount,uint64 deadline)"
    );
    bytes32 private constant CONFIRM = keccak256("ConfirmCardPayment(bytes32 payment)");

    address public immutable payments;
    uint128 public immutable withoutPinAmount;
    uint32 public immutable withoutPinCount;
    mapping(bytes32 => Card) private cards;
    mapping(bytes32 => bool) public used;
    mapping(bytes32 => AnyDay.Paid) private paid;
    error AlreadyUsed();

    event Changed(bytes32 indexed cardId, address indexed owner, uint64 version, bool frozen);
    event Accepted(bytes32 indexed paymentId, bytes32 indexed cardId, address indexed to, uint256 amount);

    constructor(address payments_, uint128 amount, uint32 count) {
        if (block.chainid != 84532 && block.chainid != 31337) revert OnlyTestNetworks(block.chainid);
        if (payments_ == address(0) || amount == 0 || count == 0) revert InvalidTerms();
        payments = payments_;
        withoutPinAmount = amount;
        withoutPinCount = count;
    }

    /// The same wallet formats as a personal payment link. The two signatures
    /// in the proof are in memory after decoding the payment contract's bytes.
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
        bytes32 domain = keccak256(abi.encode(DOMAIN, keccak256("WalletCard"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked(hex"1901", domain, words));
    }

    function read(bytes32 cardId) external view returns (Card memory card) {
        card = cards[cardId];
        (card.spent, card.frees) = paid[cardId].counts();
    }

    function termsDigest(Terms calldata terms) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(TERMS, terms)));
    }

    /// Version zero creates the card. Every change, including freezing and reopening,
    /// invalidates all earlier instructions. Neither changing limits nor replacing a key clears usage.
    function configure(Terms calldata terms, bytes calldata signature) external returns (bytes32 id) {
        if (terms.owner == address(0) || terms.signer == address(0) || terms.perPayment == 0 ||
            terms.perPayment > terms.perDay || terms.slot == bytes32(0)) revert InvalidTerms();
        if (block.timestamp >= terms.deadline) revert Expired();
        id = keccak256(abi.encode(terms.owner, terms.slot));
        Card storage card = cards[id];
        if (card.version != terms.version) revert WrongVersion();
        if (!signedBy(terms.owner, termsDigest(terms), signature)) revert WrongSignature();
        card.owner = terms.owner;
        card.signer = terms.signer;
        card.perPayment = terms.perPayment;
        card.perDay = terms.perDay;
        card.frozen = terms.frozen;
        emit Changed(id, terms.owner, ++card.version, terms.frozen);
    }

    function paymentDigest(bytes32 cardId, uint64 version, bytes32 paymentId, address to, uint256 amount, uint64 deadline)
        public view returns (bytes32)
    {
        return _typed(keccak256(abi.encode(PAYMENT, cardId, version, paymentId, to, amount, deadline)));
    }

    function confirmationDigest(bytes32 payment) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(CONFIRM, payment)));
    }

    /// No PIN, PIN hash or terminal assertion is accepted. When needed the owner
    /// approves this particular payment separately on their own device.
    function spend(bytes32 paymentId, address to, uint256 amount, bytes calldata proof) external returns (address payer) {
        if (msg.sender != payments) revert PaymentContractOnly();
        if (used[paymentId]) revert AlreadyUsed();
        Proof memory p = abi.decode(proof, (Proof));
        Card storage card = cards[p.cardId];
        payer = card.owner;
        if (payer == address(0) || to == address(0) || to == payer || amount == 0 || paymentId == bytes32(0)) revert InvalidTerms();
        if (card.frozen) revert Frozen();
        if (p.version != card.version) revert WrongVersion();
        if (block.timestamp >= p.deadline) revert Expired();
        if (amount > card.perPayment) revert OverLimit();
        if (!paid[p.cardId].add(amount, card.perDay)) revert OverLimit();
        bytes32 digest = paymentDigest(p.cardId, p.version, paymentId, to, amount, p.deadline);
        if (!signedBy(card.signer, digest, p.signature)) revert WrongSignature();
        if (p.confirmation.length != 0) {
            if (!signedBy(payer, confirmationDigest(digest), p.confirmation)) revert WrongSignature();
            card.withoutPin = 0;
            card.sinceConfirmation = 0;
            // Only a settings change advances the version. A confirmed sale racing
            // an owner-signed freeze must not invalidate it. The payment id is single-use.
        } else {
            if (amount + card.sinceConfirmation > withoutPinAmount || card.withoutPin >= withoutPinCount) revert ConfirmationNeeded();
            ++card.withoutPin;
            card.sinceConfirmation += uint128(amount);
        }
        used[paymentId] = true;
        emit Accepted(paymentId, p.cardId, to, amount);
    }
}
