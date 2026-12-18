// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20Minimal} from "../amm/IERC20Minimal.sol";

/**
 * SOVEREIGN P2P ESCROW — Protocol Plane (board S-A3 / `protocol.escrow`).
 *
 * Not the ledger escrow in svc-p2p. Here the CONTRACT holds the ERC-20. The platform has no role, no pause and no key.
 *
 * Lifecycle: open → lock → markPaid → { release | returnToSeller | dispute → arbiter }.
 *
 *   Locked    the seller's coins are held and the payment window is running. The seller takes them back only after
 *             `paymentDeadline`, and only while the buyer has not marked the deal paid.
 *   Paid      the buyer has marked it paid. From here the seller never takes the coins back on their own.
 *   Disputed  a party asked for a ruling. Only an arbiter named at `open` can rule.
 *
 * In every held state the seller may release to the buyer and the buyer may return to the seller. No timer and no third
 * party moves a paid deal: if the two never agree and named no arbiter, the coins stay here.
 */
contract SovereignEscrow {
    enum Status {
        None,
        Open, // terms fixed, no tokens yet
        Locked, // seller funds held, payment window running
        Paid, // the buyer has marked the deal paid
        Disputed,
        Released,
        Refunded
    }

    struct Deal {
        address seller;
        address buyer;
        address token;
        uint128 amount;
        /** Optional, and never a party to the deal. address(0) = nobody but the two parties can move the coins. */
        address arbiter;
        /** Optional fee on release; address(0) or 0 bps = no fee. */
        address feeRecipient;
        uint16 feeBps;
        uint32 paymentWindow; // seconds the buyer has from `lock`
        uint64 paymentDeadline; // 0 until locked
        Status status;
    }

    uint256 public nextDealId = 1;
    mapping(uint256 dealId => Deal) public deals;

    event DealOpened(
        uint256 indexed dealId,
        address indexed seller,
        address indexed buyer,
        address token,
        uint128 amount,
        address arbiter,
        address feeRecipient,
        uint16 feeBps,
        uint32 paymentWindow
    );
    event DealLocked(uint256 indexed dealId, uint128 amount, uint64 paymentDeadline);
    event DealPaid(uint256 indexed dealId, address indexed buyer);
    event DealReleased(uint256 indexed dealId, address indexed buyer, uint128 net, uint128 fee);
    event DealRefunded(uint256 indexed dealId, address indexed seller, uint128 amount);
    event DealDisputed(uint256 indexed dealId, address indexed by);
    event DealArbiterResolved(uint256 indexed dealId, address indexed arbiter, bool releaseToBuyer);

    error BadParties();
    error BadAmount();
    error BadFee();
    error BadWindow();
    error BadStatus();
    error NotSeller();
    error NotBuyer();
    error NotParty();
    error NotArbiter();
    error TransferInFailed();
    error TransferOutFailed();
    error DeadlineNotReached();
    error NoArbiter();

    /**
     * @param arbiter Named by the seller here, so the buyer reads it before paying. It can be neither party.
     * @param paymentWindow Seconds from `lock` during which the seller cannot take the coins back.
     */
    function open(
        address buyer,
        address token,
        uint128 amount,
        address arbiter,
        address feeRecipient,
        uint16 feeBps,
        uint32 paymentWindow
    ) external returns (uint256 dealId) {
        if (buyer == address(0) || buyer == msg.sender) revert BadParties();
        if (arbiter != address(0) && (arbiter == msg.sender || arbiter == buyer)) revert BadParties();
        if (token == address(0) || amount == 0) revert BadAmount();
        if (feeBps > 10_000) revert BadFee();
        if (feeBps > 0 && feeRecipient == address(0)) revert BadFee();
        if (paymentWindow == 0) revert BadWindow();

        dealId = nextDealId++;
        deals[dealId] = Deal({
            seller: msg.sender,
            buyer: buyer,
            token: token,
            amount: amount,
            arbiter: arbiter,
            feeRecipient: feeRecipient,
            feeBps: feeBps,
            paymentWindow: paymentWindow,
            paymentDeadline: 0,
            status: Status.Open
        });

        emit DealOpened(dealId, msg.sender, buyer, token, amount, arbiter, feeRecipient, feeBps, paymentWindow);
    }

    /** The seller pays `amount` in, and the payment window starts. A token that delivers less is refused: deals share one balance. */
    function lock(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (d.status != Status.Open) revert BadStatus();
        if (msg.sender != d.seller) revert NotSeller();

        uint64 deadline = uint64(block.timestamp + d.paymentWindow);
        d.status = Status.Locked;
        d.paymentDeadline = deadline;

        IERC20Minimal token = IERC20Minimal(d.token);
        uint128 amount = d.amount;
        uint256 before = token.balanceOf(address(this));
        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferInFailed();
        if (token.balanceOf(address(this)) != before + amount) revert TransferInFailed();

        emit DealLocked(dealId, amount, deadline);
    }

    /** The buyer marks the deal paid. Allowed after the deadline too, for as long as the seller has not refunded. */
    function markPaid(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (d.status != Status.Locked) revert BadStatus();
        if (msg.sender != d.buyer) revert NotBuyer();
        d.status = Status.Paid;
        emit DealPaid(dealId, msg.sender);
    }

    /** The seller releases to the buyer, from any held state. */
    function release(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (!_held(d.status)) revert BadStatus();
        if (msg.sender != d.seller) revert NotSeller();
        _release(dealId, d);
    }

    /** The seller takes the coins back from a deal nobody marked paid, once its payment window has passed. */
    function refund(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (d.status != Status.Locked) revert BadStatus();
        if (msg.sender != d.seller) revert NotSeller();
        if (block.timestamp < d.paymentDeadline) revert DeadlineNotReached();
        _refund(dealId, d);
    }

    /** The buyer sends the coins back to the seller, from any held state. */
    function returnToSeller(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (!_held(d.status)) revert BadStatus();
        if (msg.sender != d.buyer) revert NotBuyer();
        _refund(dealId, d);
    }

    /** Either party disputes a paid deal. It starts no clock and moves nothing. */
    function dispute(uint256 dealId) external {
        Deal storage d = deals[dealId];
        if (d.status != Status.Paid) revert BadStatus();
        if (msg.sender != d.seller && msg.sender != d.buyer) revert NotParty();
        d.status = Status.Disputed;
        emit DealDisputed(dealId, msg.sender);
    }

    /** The arbiter named at `open` rules on a disputed deal. Never a platform role. */
    function arbiterResolve(uint256 dealId, bool releaseToBuyer) external {
        Deal storage d = deals[dealId];
        if (d.status != Status.Disputed) revert BadStatus();
        if (d.arbiter == address(0)) revert NoArbiter();
        if (msg.sender != d.arbiter) revert NotArbiter();

        emit DealArbiterResolved(dealId, msg.sender, releaseToBuyer);
        if (releaseToBuyer) _release(dealId, d);
        else _refund(dealId, d);
    }

    function _held(Status status) private pure returns (bool) {
        return status == Status.Locked || status == Status.Paid || status == Status.Disputed;
    }

    function _release(uint256 dealId, Deal storage d) private {
        uint128 amount = d.amount;
        uint128 fee = d.feeBps == 0 ? 0 : uint128((uint256(amount) * d.feeBps) / 10_000);
        uint128 net = amount - fee;
        d.status = Status.Released;
        d.amount = 0;

        if (fee > 0) {
            if (!IERC20Minimal(d.token).transfer(d.feeRecipient, fee)) revert TransferOutFailed();
        }
        if (!IERC20Minimal(d.token).transfer(d.buyer, net)) revert TransferOutFailed();
        emit DealReleased(dealId, d.buyer, net, fee);
    }

    function _refund(uint256 dealId, Deal storage d) private {
        uint128 amount = d.amount;
        d.status = Status.Refunded;
        d.amount = 0;
        if (!IERC20Minimal(d.token).transfer(d.seller, amount)) revert TransferOutFailed();
        emit DealRefunded(dealId, d.seller, amount);
    }
}
