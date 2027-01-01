// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IDollars, IGuard, PayOnce} from "./PayOnce.sol";

interface ISignedBy {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

/// What a savings pool answers, by ERC-4626, and `permit` for its shares by ERC-2612.
interface ISavingsPool {
    function asset() external view returns (address);
    function balanceOf(address account) external view returns (uint256);
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
}

/**
 * One payment out of somebody's wallet and their savings: what the wallet lacks comes out of savings, and the whole payment goes into `PayOnce`, in one
 * transaction. Both happen or neither does, so nothing is left halfway.
 *
 * The person signs the payment as any other, and besides it which part comes out of savings, for this payment alone. Whoever hands it in can change neither.
 * This contract is the payment's guard, so the same signature can't take all of it out of the wallet without the part from savings.
 *
 * It never has a dollar or a share. There is no owner, no pause and no upgrade.
 */
contract PayTogether is IGuard {
    struct FromSavings {
        address pool;
        /// Exactly this much comes out of it.
        uint256 amount;
        /// The most shares it may cost. A pool that lost something since would take more, and then nothing is paid.
        uint256 mostShares;
    }
    /// What lets this contract take shares, by ERC-2612. `deadline` zero: they allowed it before.
    struct Permit {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    bytes32 private constant FROM_SAVINGS_TYPEHASH =
        keccak256("FromSavings(bytes32 payment,address person,address pool,uint256 amount,uint256 mostShares)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    PayOnce public immutable payments;
    IDollars public immutable token;
    /// The payment that goes in right now, and whose it is, once its part from savings has come. Nothing outside a call.
    bytes32 private opening;
    address private payer;
    bool private busy;

    event Together(bytes32 indexed id, address indexed payer, address indexed pool, uint256 amount, uint256 shares);

    /// Only where dollars are worth nothing: nobody from outside has looked at this yet.
    constructor(PayOnce payments_) {
        require(block.chainid == 84532 || block.chainid == 31337, "together: not this network");
        payments = payments_;
        token = payments_.token();
    }

    function open(
        PayOnce.Terms calldata t,
        uint256 validBefore,
        bytes calldata signature,
        FromSavings calldata from,
        bytes calldata fromSignature,
        Permit calldata allowed
    ) external returns (bytes32 id) {
        require(!busy, "together: one at a time");
        busy = true;
        require(t.guard == address(this), "together: not for here");
        require(from.amount > 0 && from.amount <= t.amount, "together: bad amount");
        id = payments.idOf(t);
        require(signedBy(t.payer, digestOf(id, t.payer, from), fromSignature), "together: not signed");

        ISavingsPool pool = ISavingsPool(from.pool);
        require(pool.asset() == address(token), "together: other dollars");
        // Somebody may have handed it in a moment ago. What counts is whether the shares can be taken.
        if (allowed.deadline != 0)
            try pool.permit(t.payer, address(this), type(uint256).max, allowed.deadline, allowed.v, allowed.r, allowed.s) {} catch {}
        (uint256 had, uint256 hadShares) = (token.balanceOf(t.payer), pool.balanceOf(t.payer));
        pool.withdraw(from.amount, t.payer, t.payer);
        // What the pool says it did counts for nothing. What the person has now does.
        require(token.balanceOf(t.payer) == had + from.amount, "together: wrong amount came out");
        uint256 shares = hadShares - pool.balanceOf(t.payer);
        require(shares <= from.mostShares, "together: too many shares");

        (opening, payer) = (id, t.payer);
        payments.open(t, validBefore, signature, "");
        (opening, payer) = (bytes32(0), address(0));
        require(token.balanceOf(t.payer) == had + from.amount - t.amount, "together: wrong amount went");
        emit Together(id, t.payer, from.pool, from.amount, shares);
        busy = false;
    }

    /// Asked by `PayOnce` in the middle of a payment. Yes only to the one that this contract puts in at this moment.
    function spend(bytes32 paymentId, address, uint256, bytes calldata) external view returns (address) {
        require(msg.sender == address(payments) && paymentId != bytes32(0) && paymentId == opening, "together: not by itself");
        return payer;
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Pay together"), keccak256("1"), block.chainid, address(this)));
    }

    /// What the person signs beside the payment.
    function digestOf(bytes32 id, address person, FromSavings calldata from) public view returns (bytes32) {
        bytes32 said = keccak256(abi.encode(FROM_SAVINGS_TYPEHASH, id, person, from.pool, from.amount, from.mostShares));
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), said));
    }

    function signedBy(address who, bytes32 hash, bytes calldata signature) private view returns (bool) {
        if (signature.length == 65 && uint256(bytes32(signature[32:64])) <= HALF_ORDER) {
            address signer = ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64]));
            if (signer != address(0) && signer == who) return true;
        }
        if (who.code.length == 0) return false;
        (bool ok, bytes memory answer) = who.staticcall(abi.encodeCall(ISignedBy.isValidSignature, (hash, signature)));
        return ok && answer.length >= 32 && bytes32(answer) == bytes32(ISignedBy.isValidSignature.selector);
    }
}
