// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// The parts of Circle's USDC (FiatTokenV2_2) this contract uses.
interface IDollars {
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

interface ISignedByContract {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

/// Says yes or no to a payment in the same transaction, for instance for a card. It moves no dollars.
interface IGuard {
    function spend(bytes32 paymentId, address to, uint256 amount, bytes calldata proof) external returns (address payer);
}

/**
 * Holds what somebody pays out of their own wallet until the partner who makes the payment says, signed, that it is made. Not made, or nobody
 * says anything until `until`: it goes back to the same wallet. One of the two, once. Nobody else can move it: there is no owner, no pause and
 * no upgrade. Anyone may submit any of the calls; what may happen is decided by signatures and the clock.
 *
 * Our part of a payment stays here as long as the payment can still be refunded, so that a refund brings all of it back in one transaction.
 *
 * USDC sent here with a plain transfer belongs to no payment and cannot be taken out again.
 */
contract PayOnce {
    enum State {
        None,
        Held,
        Paid,
        Returned
    }

    struct Terms {
        address payer;
        /// Who makes the payment, and gets `amount - ours` for it. Their signature is the only word that counts.
        address partner;
        /// Zero, or a contract that has to agree.
        address guard;
        uint256 amount;
        uint256 ours;
        /// The hash of everything the payer agreed to.
        bytes32 purpose;
        /// Zero: there is nothing to wait for, and the partner gets their part in the same transaction, as at a shop's own till.
        uint256 until;
    }

    struct Payment {
        address payer;
        uint64 until;
        State state;
        address partner;
        /// Until then it can be refunded, and our part stays. Zero: it isn't paid.
        uint64 refundsUntil;
        uint128 amount;
        uint128 ours;
        uint128 refunded;
        bool collected;
    }

    bytes32 private constant PAYMENT_TYPEHASH = keccak256(
        "Payment(uint256 chainId,address at,address payer,address partner,address guard,uint256 amount,uint256 ours,bytes32 purpose,uint256 until)"
    );
    bytes32 private constant REFUND_TYPEHASH = keccak256("Refund(bytes32 payment,uint256 before,uint256 back)");
    bytes32 private constant PAID_TYPEHASH = keccak256("Paid(bytes32 payment)");
    bytes32 private constant NOT_PAID_TYPEHASH = keccak256("NotPaid(bytes32 payment)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /// Half the order of the curve. Every signature has a second form above it, which anybody can work out and no wallet makes.
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    IDollars public immutable token;
    /// Where our part goes once nothing of the payment can come back any more.
    address public immutable house;
    /// The longest a payment may wait for its partner, in seconds.
    uint256 public immutable longest;
    /// How long a payment can be refunded after it was made, in seconds.
    uint256 public immutable refundTime;

    mapping(bytes32 id => Payment) public payments;
    /// All that waits for its partner, and all of ours that could still go back. Together never more than the balance, except in the middle of a call.
    uint256 public held;
    uint256 public ours;
    /// One call at a time. Whoever is called from here, a guard or anything behind it, can change nothing here until that call is over.
    bool private busy;

    event Held(bytes32 indexed id, address indexed payer, address indexed partner, uint256 amount, uint256 ours, uint256 until);
    event Paid(bytes32 indexed id, address indexed partner, uint256 amount);
    event Returned(bytes32 indexed id, address indexed payer, uint256 amount);
    event Refunded(bytes32 indexed id, address indexed payer, uint256 amount, uint256 ours, uint256 refunded);
    event Collected(bytes32 indexed id, uint256 amount);

    modifier alone() {
        require(!busy, "pay: one at a time");
        busy = true;
        _;
        busy = false;
    }

    constructor(IDollars token_, address house_, uint256 longest_, uint256 refundTime_) {
        require(address(token_).code.length > 0, "pay: no token");
        require(house_ != address(0) && house_ != address(token_), "pay: bad house");
        require(longest_ > 0 && longest_ <= 366 days && refundTime_ > 0 && refundTime_ <= 366 days, "pay: bad times");
        token = token_;
        house = house_;
        longest = longest_;
        refundTime = refundTime_;
    }

    /// The payment's id, which is also the nonce that the payer signs: their signature fits these terms and no others.
    function idOf(Terms calldata t) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                PAYMENT_TYPEHASH, block.chainid, address(this), t.payer, t.partner, t.guard, t.amount, t.ours, t.purpose, t.until
            )
        );
    }

    /// Takes the payer's USDC in. `signature` is theirs, over the token's own `ReceiveWithAuthorization` with the id as nonce.
    function open(Terms calldata t, uint256 validBefore, bytes calldata signature, bytes calldata proof) external alone returns (bytes32 id) {
        require(t.payer != address(this) && t.payer != t.partner, "pay: bad payer");
        require(t.partner != address(0) && t.partner != address(this) && t.partner != address(token), "pay: bad partner");
        require(t.amount > 0 && t.amount <= type(uint128).max && t.ours < t.amount, "pay: bad amount");
        require(t.until == 0 || t.until > block.timestamp, "pay: too late");
        require(t.until <= block.timestamp + longest, "pay: waits too long");
        id = idOf(t);
        require(payments[id].state == State.None, "pay: exists");
        payments[id] =
            Payment(t.payer, uint64(t.until), State.Held, t.partner, 0, uint128(t.amount), uint128(t.ours), 0, false);
        held += t.amount;
        // Settled before anybody else's code runs. Should a step after it fail, none of it has happened.
        if (t.until == 0) settle(payments[id]);
        takeIn(t.payer, t.amount, validBefore, id, signature);
        // Last, because whose code that is only the payer knows. By now everything here is as it stays.
        if (t.guard != address(0)) require(IGuard(t.guard).spend(id, t.partner, t.amount, proof) == t.payer, "pay: guard says no");
        emit Held(id, t.payer, t.partner, t.amount, t.ours, t.until);
        if (t.until == 0) send(id, payments[id]);
    }

    /// The partner has made the payment, and gets their part. Too late after `until`, whatever they have done.
    function take(bytes32 id, bytes calldata signature) external alone {
        Payment storage p = payments[id];
        require(p.state == State.Held, "pay: not waiting");
        require(block.timestamp < p.until, "pay: too late");
        require(signedBy(p.partner, paidDigest(id), signature), "pay: not the partner");
        settle(p);
        send(id, p);
    }

    function settle(Payment storage p) private {
        p.state = State.Paid;
        p.refundsUntil = uint64(block.timestamp + refundTime);
        held -= p.amount;
        ours += p.ours;
    }

    function send(bytes32 id, Payment storage p) private {
        require(token.transfer(p.partner, p.amount - p.ours), "pay: transfer failed");
        emit Paid(id, p.partner, p.amount);
    }

    /// Back to the payer: when the partner says so, and by anyone once the time is over.
    function giveBack(bytes32 id, bytes calldata signature) external alone {
        Payment storage p = payments[id];
        require(p.state == State.Held, "pay: not waiting");
        require(block.timestamp >= p.until || signedBy(p.partner, notPaidDigest(id), signature), "pay: still waiting");
        p.state = State.Returned;
        held -= p.amount;
        require(token.transfer(p.payer, p.amount), "pay: transfer failed");
        emit Returned(id, p.payer, p.amount);
    }

    /// The number of the next refund of this payment. Each fits only after the ones before it, so none counts twice.
    function refundIdOf(bytes32 id, uint256 back) public view returns (bytes32) {
        return keccak256(abi.encode(REFUND_TYPEHASH, id, payments[id].refunded, back));
    }

    /// What of a refund is our part: of all that has come back, the same share as of the payment.
    function oursIn(bytes32 id, uint256 back) public view returns (uint256) {
        Payment storage p = payments[id];
        if (p.amount == 0) return 0;
        return uint256(p.ours) * (p.refunded + back) / p.amount - uint256(p.ours) * p.refunded / p.amount;
    }

    /// `back` to the payer: the partner's part out of their wallet, with their signature over `ReceiveWithAuthorization`, and ours from here.
    function refund(bytes32 id, uint256 back, uint256 validBefore, bytes calldata signature) external alone {
        Payment storage p = payments[id];
        require(p.state == State.Paid && !p.collected, "pay: no refund");
        require(block.timestamp < p.refundsUntil, "pay: too late");
        require(back > 0 && back <= p.amount - p.refunded, "pay: bad amount");
        bytes32 number = refundIdOf(id, back);
        uint256 our = oursIn(id, back);
        p.refunded += uint128(back);
        ours -= our;
        takeIn(p.partner, back - our, validBefore, number, signature);
        require(token.transfer(p.payer, back), "pay: transfer failed");
        emit Refunded(id, p.payer, back, our, p.refunded);
    }

    /// What is left of our part, once nothing of the payment can come back any more. Anybody may send it home.
    function collect(bytes32 id) external alone {
        Payment storage p = payments[id];
        require(p.state == State.Paid && !p.collected, "pay: nothing here");
        require(block.timestamp >= p.refundsUntil, "pay: still refundable");
        uint256 left = p.ours - uint256(p.ours) * p.refunded / p.amount;
        p.collected = true;
        ours -= left;
        require(token.transfer(house, left), "pay: transfer failed");
        emit Collected(id, left);
    }

    function takeIn(address from, uint256 amount, uint256 validBefore, bytes32 number, bytes calldata signature) private {
        uint256 before = token.balanceOf(address(this));
        token.receiveWithAuthorization(from, address(this), amount, 0, validBefore, number, signature);
        require(token.balanceOf(address(this)) == before + amount, "pay: wrong amount came in");
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Pay once"), keccak256("1"), block.chainid, address(this)));
    }

    function paidDigest(bytes32 id) public view returns (bytes32) {
        return digest(keccak256(abi.encode(PAID_TYPEHASH, id)));
    }

    function notPaidDigest(bytes32 id) public view returns (bytes32) {
        return digest(keccak256(abi.encode(NOT_PAID_TYPEHASH, id)));
    }

    function digest(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    /// Zero when the signature is not one. No payment has the zero address as its partner.
    function recover(bytes32 hash, bytes calldata signature) private pure returns (address) {
        if (signature.length != 65 || uint256(bytes32(signature[32:64])) > HALF_ORDER) return address(0);
        return ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64]));
    }

    function signedBy(address signer, bytes32 hash, bytes calldata signature) private view returns (bool) {
        if (recover(hash, signature) == signer) return true;
        if (signer.code.length == 0) return false;
        (bool ok, bytes memory answer) = signer.staticcall(abi.encodeCall(ISignedByContract.isValidSignature, (hash, signature)));
        return ok && answer.length >= 32 && bytes32(answer) == bytes32(ISignedByContract.isValidSignature.selector);
    }
}
