// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SovereignEscrow} from "../../contracts/escrow/SovereignEscrow.sol";
import {MockERC20} from "../../contracts/escrow/MockERC20.sol";

/// Foundry cheatcodes without vendoring forge-std (no submodule).
interface Vm {
    function prank(address) external;
    function warp(uint256) external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

/// Delivers one unit less than it was asked to move.
contract ShortToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        balanceOf[from] -= amount;
        balanceOf[to] += amount - 1;
        return true;
    }
}

/**
 * Who can move a deal's coins, from which state. The seller's coins leave the contract once: to the buyer by the seller,
 * to the seller by the buyer, by a named arbiter once disputed, or to the seller alone while nobody has marked the deal
 * paid and its payment window has passed.
 */
contract SovereignEscrowForgeTest {
    uint128 internal constant AMOUNT = 1_000;
    uint32 internal constant WINDOW = 900;
    bytes32 internal constant ORDER = keccak256("order");
    address internal constant SELLER = address(0x5E11);
    address internal constant BUYER = address(0xB0B);
    address internal constant ARBITER = address(0xA4B);
    address internal constant STRANGER = address(0x57A);

    SovereignEscrow internal escrow;
    MockERC20 internal token;

    function setUp() public {
        escrow = new SovereignEscrow();
        token = new MockERC20();
    }

    function _open(address arbiter) internal returns (uint256 id) {
        vm.prank(SELLER);
        id = escrow.open(BUYER, address(token), AMOUNT, arbiter, WINDOW, ORDER);
    }

    function _lock(address arbiter) internal returns (uint256 id) {
        id = _open(arbiter);
        token.mint(SELLER, AMOUNT);
        vm.prank(SELLER);
        token.approve(address(escrow), AMOUNT);
        vm.prank(SELLER);
        escrow.lock(id);
    }

    function _paid(address arbiter) internal returns (uint256 id) {
        id = _lock(arbiter);
        vm.prank(BUYER);
        escrow.markPaid(id);
    }

    function _disputed(address arbiter, address by) internal returns (uint256 id) {
        id = _paid(arbiter);
        vm.prank(by);
        escrow.dispute(id);
    }

    /// One call as `who`; true when it went through.
    function _call(address who, bytes memory data) internal returns (bool ok) {
        vm.prank(who);
        (ok, ) = address(escrow).call(data);
    }

    function _as(address who, bytes4 selector, uint256 id) internal returns (bool) {
        return _call(who, abi.encodeWithSelector(selector, id));
    }

    function _status(uint256 id) internal view returns (SovereignEscrow.Status status) {
        (, , , , , , , status, ) = escrow.deals(id);
    }

    function _settled(uint256 id, address to) internal view {
        require(token.balanceOf(to) == AMOUNT, "the whole amount reached the right party");
        require(token.balanceOf(address(escrow)) == 0, "nothing left behind");
        (, , , uint128 held, , , , , ) = escrow.deals(id);
        require(held == 0, "the deal holds nothing");
    }

    // ── once marked paid, the seller never recovers the coins alone ──────────

    // Catches: any call, order or wait that lets a seller take back coins a buyer has paid for; only random sequences reach it.
    function testFuzz_seller_alone_never_recovers_a_paid_deal(uint256 seed, bool disputedByBuyer, bool withArbiter) public {
        uint256 id = _paid(withArbiter ? ARBITER : address(0));
        if (disputedByBuyer) require(_as(BUYER, escrow.dispute.selector, id), "buyer disputes");
        for (uint256 i = 0; i < 12; i++) {
            uint256 roll = uint256(keccak256(abi.encode(seed, i)));
            vm.warp(block.timestamp + (roll >> 128) % 3650 days);
            address who = roll % 2 == 0 ? SELLER : STRANGER;
            uint256 pick = (roll >> 8) % 6;
            if (pick == 0) _as(who, escrow.refund.selector, id);
            else if (pick == 1) _as(who, escrow.dispute.selector, id);
            else if (pick == 2) _as(who, escrow.returnToSeller.selector, id);
            else if (pick == 3) _as(who, escrow.lock.selector, id);
            else if (pick == 4) _call(who, abi.encodeWithSelector(escrow.arbiterResolve.selector, id, false));
            else _as(who, escrow.markPaid.selector, id);
            require(token.balanceOf(SELLER) == 0, "the seller took the coins back");
            require(token.balanceOf(address(escrow)) == AMOUNT, "the coins left the contract");
        }
    }

    // Catches: a dispute timeout that pays the seller who opened the dispute and waited.
    function test_paid_deal_has_no_timer() public {
        uint256 id = _disputed(address(0), SELLER);
        vm.warp(block.timestamp + 3650 days);
        require(!_as(SELLER, escrow.refund.selector, id), "refund");
        require(!_as(SELLER, bytes4(keccak256("settleTimeout(uint256)")), id), "settleTimeout");
        require(token.balanceOf(address(escrow)) == AMOUNT, "the coins stay");
    }

    // ── the payment window ───────────────────────────────────────────────────

    // Catches: a refund while the buyer is still inside the time they were given to pay.
    function testFuzz_seller_refund_waits_for_the_payment_window(uint32 early) public {
        uint256 id = _lock(address(0));
        uint256 lockedAt = block.timestamp;
        vm.warp(lockedAt + (uint256(early) % WINDOW));
        require(!_as(SELLER, escrow.refund.selector, id), "refunded inside the window");
        vm.warp(lockedAt + WINDOW);
        require(!_as(STRANGER, escrow.refund.selector, id) && !_as(BUYER, escrow.refund.selector, id), "only the seller");
        require(_as(SELLER, escrow.refund.selector, id), "refund at the deadline");
        _settled(id, SELLER);
    }

    // Catches: a deal opened early and locked late, refundable at once.
    function test_the_window_starts_at_lock_not_at_open() public {
        uint256 id = _open(address(0));
        vm.warp(block.timestamp + 10 days);
        token.mint(SELLER, AMOUNT);
        vm.prank(SELLER);
        token.approve(address(escrow), AMOUNT);
        vm.prank(SELLER);
        escrow.lock(id);
        require(!_as(SELLER, escrow.refund.selector, id), "the buyer still has the whole window");
        (, , , , , , uint64 deadline, , ) = escrow.deals(id);
        require(deadline == block.timestamp + WINDOW, "deadline from lock");
    }

    // Catches: a buyer who paid in time and marked late losing the coins.
    function test_a_late_mark_still_holds_the_coins_until_refunded() public {
        uint256 id = _lock(address(0));
        vm.warp(block.timestamp + WINDOW + 1 days);
        require(_as(BUYER, escrow.markPaid.selector, id), "late mark");
        require(!_as(SELLER, escrow.refund.selector, id), "no refund after the mark");
        uint256 other = _lock(address(0));
        vm.warp(block.timestamp + WINDOW);
        require(_as(SELLER, escrow.refund.selector, other), "refund");
        require(!_as(BUYER, escrow.markPaid.selector, other), "nothing left to mark");
    }

    // ── who may do what ──────────────────────────────────────────────────────

    // Catches: someone else's mark freezing the seller's coins.
    function test_only_the_buyer_marks_paid_and_only_once() public {
        uint256 id = _open(address(0));
        require(!_as(BUYER, escrow.markPaid.selector, id), "not before the coins are locked");
        id = _lock(address(0));
        require(!_as(SELLER, escrow.markPaid.selector, id) && !_as(STRANGER, escrow.markPaid.selector, id), "only the buyer");
        require(_as(BUYER, escrow.markPaid.selector, id), "buyer");
        require(_status(id) == SovereignEscrow.Status.Paid, "paid");
        require(!_as(BUYER, escrow.markPaid.selector, id), "once");
    }

    // Catches: a dispute on an unpaid deal blocking the seller's refund.
    function test_dispute_needs_a_paid_deal_and_a_party() public {
        uint256 id = _lock(address(0));
        require(!_as(SELLER, escrow.dispute.selector, id) && !_as(BUYER, escrow.dispute.selector, id), "not while locked");
        require(_as(BUYER, escrow.markPaid.selector, id), "paid");
        require(!_as(STRANGER, escrow.dispute.selector, id), "a party only");
        require(_as(SELLER, escrow.dispute.selector, id), "seller disputes");
        require(!_as(BUYER, escrow.dispute.selector, id), "once");
    }

    // Catches: a settled deal paid again out of another deal's coins.
    function testFuzz_release_and_return_settle_once_from_every_held_state(uint8 state, bool byBuyer) public {
        uint256 id = state % 3 == 0 ? _lock(address(0)) : state % 3 == 1 ? _paid(address(0)) : _disputed(address(0), BUYER);
        bytes4 selector = byBuyer ? escrow.returnToSeller.selector : escrow.release.selector;
        address right = byBuyer ? BUYER : SELLER;
        require(!_as(byBuyer ? SELLER : BUYER, selector, id) && !_as(STRANGER, selector, id), "only its own party");
        require(_as(right, selector, id), "settles");
        _settled(id, byBuyer ? SELLER : BUYER);
        // Another deal's coins are in the same contract: nothing can settle the first one twice.
        _lock(address(0));
        vm.warp(block.timestamp + WINDOW);
        require(
            !_as(SELLER, escrow.release.selector, id) &&
                !_as(BUYER, escrow.returnToSeller.selector, id) &&
                !_as(SELLER, escrow.refund.selector, id) &&
                !_as(BUYER, escrow.markPaid.selector, id) &&
                !_as(BUYER, escrow.dispute.selector, id),
            "settled is final"
        );
        require(token.balanceOf(address(escrow)) == AMOUNT, "the other deal is whole");
    }

    // Catches: a ruling by a party, a stranger, or on a deal that named no arbiter.
    function testFuzz_only_the_named_arbiter_rules_and_only_once_disputed(bool toBuyer) public {
        uint256 id = _paid(ARBITER);
        bytes memory ruling = abi.encodeWithSelector(escrow.arbiterResolve.selector, id, toBuyer);
        require(!_call(ARBITER, ruling), "not before a dispute");
        require(_as(BUYER, escrow.dispute.selector, id), "dispute");
        require(!_call(SELLER, ruling) && !_call(BUYER, ruling) && !_call(STRANGER, ruling), "only the arbiter");
        require(_call(ARBITER, ruling), "ruling");
        _settled(id, toBuyer ? BUYER : SELLER);
        uint256 none = _disputed(address(0), BUYER);
        require(!_call(address(0), abi.encodeWithSelector(escrow.arbiterResolve.selector, none, false)), "no arbiter named");
    }

    // Catches: a seller who names themselves the judge, or gives the buyer no time.
    function test_a_party_cannot_be_the_arbiter_and_a_window_is_required() public {
        vm.prank(SELLER);
        try escrow.open(BUYER, address(token), AMOUNT, SELLER, WINDOW, ORDER) {
            revert("the seller named themselves");
        } catch {}
        vm.prank(SELLER);
        try escrow.open(BUYER, address(token), AMOUNT, BUYER, WINDOW, ORDER) {
            revert("the seller named the buyer");
        } catch {}
        vm.prank(SELLER);
        try escrow.open(BUYER, address(token), AMOUNT, address(0), 0, ORDER) {
            revert("no payment window");
        } catch {}
    }

    // Catches: a deal shown as funded that holds less than its amount.
    function test_a_token_that_delivers_less_is_refused() public {
        token = MockERC20(address(new ShortToken()));
        uint256 id = _open(address(0));
        token.mint(SELLER, AMOUNT);
        require(!_as(SELLER, escrow.lock.selector, id), "locked short");
        require(_status(id) == SovereignEscrow.Status.Open && token.balanceOf(SELLER) == AMOUNT, "nothing moved");
    }
}
