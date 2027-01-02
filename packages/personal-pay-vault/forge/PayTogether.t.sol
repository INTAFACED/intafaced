// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IDollars, PayOnce} from "../contracts/PayOnce.sol";
import {PayTogether} from "../contracts/PayTogether.sol";
import {ICircleUsdc, WithUsdc} from "./Usdc.sol";
import {WithPayOnce} from "./PayOnce.t.sol";

/// One share is one dollar unit, until a loss. It does what its bad days say.
contract Pool {
    ICircleUsdc private immutable usdc;
    address public asset;
    uint256 public sharesForAHundred = 100;
    bool public short;
    bytes public callsBack;
    address public callsWhom;
    bool public wentThrough;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public nonces;
    bytes32 public constant DOMAIN_SEPARATOR = keccak256("a pool");
    bytes32 public constant PERMIT =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    constructor(ICircleUsdc usdc_) {
        (usdc, asset) = (usdc_, address(usdc_));
    }

    function give(address who, uint256 shares) external {
        balanceOf[who] += shares;
    }

    function otherDollars() external {
        asset = address(1);
    }

    function lose(uint256 per) external {
        sharesForAHundred = per;
    }

    function paysShort() external {
        short = true;
    }

    function callBack(address whom, bytes calldata data) external {
        (callsWhom, callsBack) = (whom, data);
    }

    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        bytes32 said = keccak256(abi.encode(PERMIT, owner, spender, value, nonces[owner]++, deadline));
        address by = ecrecover(keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, said)), v, r, s);
        require(block.timestamp <= deadline && by == owner, "pool: permit");
        allowance[owner][spender] = value;
    }

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        shares = assets * sharesForAHundred / 100;
        require(allowance[owner][msg.sender] >= shares, "pool: not allowed");
        require(balanceOf[owner] >= shares, "pool: too little");
        balanceOf[owner] -= shares;
        if (callsWhom != address(0)) (wentThrough,) = callsWhom.call(callsBack);
        usdc.transfer(receiver, short ? assets - 1 : assets);
    }
}

interface ITransfers {
    function transfer(address to, uint256 value) external returns (bool);
}

contract PayTogetherTest is WithPayOnce {
    uint256 private constant PAYER = 0xa11ce;
    uint256 private constant PARTNER = 0x9a;
    uint256 private constant THIEF = 0xbad;
    uint256 private constant FREE = 40_000_000;
    uint256 private constant SAVED = 100_000_000;
    uint256 private constant AMOUNT = 65_000_000;
    uint256 private constant PART = 25_000_000;
    bytes32 private constant FROM =
        keccak256("FromSavings(bytes32 payment,address person,address pool,uint256 amount,uint256 mostShares)");

    PayOnce private pay;
    PayTogether private both;
    Pool private pool;
    address private payer;
    address private partner;
    PayOnce.Terms private terms;
    PayTogether.FromSavings private part;

    function setUp() public {
        setUpUsdc();
        vm.chainId(84532);
        pay = newPay();
        both = new PayTogether(pay);
        pool = new Pool(usdc);
        (payer, partner) = (vm.addr(PAYER), vm.addr(PARTNER));
        usdc.mint(payer, FREE);
        usdc.mint(address(pool), SAVED);
        pool.give(payer, SAVED);
        terms = PayOnce.Terms(payer, partner, address(both), AMOUNT, 0, keccak256("dinner"), block.timestamp + 1 hours);
        part = PayTogether.FromSavings(address(pool), PART, PART);
    }

    function before() private view returns (uint256) {
        return block.timestamp + 10 minutes;
    }

    function payment(PayOnce.Terms memory t) private view returns (bytes memory) {
        return depositTo(address(pay), PAYER, t.amount, before(), pay.idOf(t));
    }

    function partBy(uint256 key, PayOnce.Terms memory t, PayTogether.FromSavings memory from) private view returns (bytes memory) {
        return signed(key, both.digestOf(pay.idOf(t), t.payer, from));
    }

    function allowed() private view returns (PayTogether.Permit memory p) {
        p.deadline = before();
        bytes32 said = keccak256(
            abi.encode(pool.PERMIT(), payer, address(both), type(uint256).max, pool.nonces(payer), p.deadline)
        );
        (p.v, p.r, p.s) = vm.sign(PAYER, keccak256(abi.encodePacked("\x19\x01", pool.DOMAIN_SEPARATOR(), said)));
    }

    function no() private pure returns (PayTogether.Permit memory p) {}

    function goes() private returns (bytes32) {
        return both.open(terms, before(), payment(terms), part, partBy(PAYER, terms, part), allowed());
    }

    /// Each part is where it was, and nothing is stuck here.
    function untouched() private view {
        require(usdc.balanceOf(payer) == FREE && pool.balanceOf(payer) == SAVED, "something moved");
        require(pay.held() == 0 && usdc.balanceOf(address(pay)) == 0, "something is held");
        empty();
    }

    function empty() private view {
        require(usdc.balanceOf(address(both)) == 0 && pool.balanceOf(address(both)) == 0, "something lies here");
    }

    function test_the_free_dollars_and_exactly_the_part_from_savings_go_together() public {
        // Whoever hands it in.
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        vm.prank(vm.addr(THIEF));
        bytes32 id = both.open(terms, before(), signature, part, fromSignature, permit);
        require(usdc.balanceOf(payer) == 0 && pool.balanceOf(payer) == SAVED - PART, "the parts");
        require(pay.held() == AMOUNT, "held");
        empty();
        pay.take(id, signed(PARTNER, pay.paidDigest(id)));
        require(usdc.balanceOf(partner) == AMOUNT, "paid");
    }

    function test_all_of_it_can_come_out_of_savings_and_the_wallet_keeps_its_own() public {
        part.amount = AMOUNT;
        part.mostShares = AMOUNT;
        goes();
        require(usdc.balanceOf(payer) == FREE && pool.balanceOf(payer) == SAVED - AMOUNT, "the parts");
    }

    function test_not_made_all_of_it_comes_back_to_the_wallet_once() public {
        bytes32 id = goes();
        bytes memory signature = signed(PARTNER, pay.notPaidDigest(id));
        pay.giveBack(id, signature);
        require(usdc.balanceOf(payer) == AMOUNT && pool.balanceOf(payer) == SAVED - PART, "back");
        vm.expectRevert("pay: not waiting");
        pay.giveBack(id, signature);
    }

    function test_handed_in_twice_it_goes_once() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        both.open(terms, before(), signature, part, fromSignature, allowed());
        usdc.mint(payer, AMOUNT);
        vm.expectRevert("pay: exists");
        both.open(terms, before(), signature, part, fromSignature, no());
        require(pool.balanceOf(payer) == SAVED - PART && usdc.balanceOf(payer) == AMOUNT, "twice");
    }

    function test_without_the_part_from_savings_the_same_signature_takes_nothing() public {
        // Enough lies in the wallet by now, and it was promised to somebody else.
        usdc.mint(payer, AMOUNT);
        bytes memory signature = payment(terms);
        vm.expectRevert("together: not by itself");
        pay.open(terms, before(), signature, "");
        require(usdc.balanceOf(payer) == FREE + AMOUNT, "gone");
        // Asked by anybody else, it says no as well.
        bytes32 id = pay.idOf(terms);
        vm.expectRevert("together: not by itself");
        both.spend(id, partner, AMOUNT, "");
    }

    function test_nobody_can_change_the_part() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        PayTogether.FromSavings memory other = part;
        other.amount = PART + 1;
        vm.expectRevert("together: not signed");
        both.open(terms, before(), signature, other, fromSignature, permit);
        other = part;
        other.mostShares = SAVED;
        vm.expectRevert("together: not signed");
        both.open(terms, before(), signature, other, fromSignature, permit);
        other = part;
        other.pool = address(new Pool(usdc));
        vm.expectRevert("together: not signed");
        both.open(terms, before(), signature, other, fromSignature, permit);
        bytes memory byThief = partBy(THIEF, terms, part);
        vm.expectRevert("together: not signed");
        both.open(terms, before(), signature, part, byThief, permit);
        untouched();
    }

    function test_a_part_that_was_signed_for_one_payment_is_good_for_no_other() public {
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        PayOnce.Terms memory other = terms;
        other.purpose = keccak256("another dinner");
        bytes memory signature = payment(other);
        vm.expectRevert("together: not signed");
        both.open(other, before(), signature, part, fromSignature, permit);
        untouched();
    }

    function test_allowed_once_it_still_takes_nothing_without_a_payment_of_theirs() public {
        goes();
        PayOnce.Terms memory other = terms;
        other.purpose = keccak256("nobody agreed to this");
        bytes memory fromSignature = partBy(THIEF, other, part);
        bytes memory signature = payment(other);
        vm.expectRevert("together: not signed");
        both.open(other, before(), signature, part, fromSignature, no());
        // The part is signed, and the payment isn't: the token says no, and the part is where it was.
        fromSignature = partBy(PAYER, other, part);
        bytes memory byThief = depositTo(address(pay), THIEF, AMOUNT, before(), pay.idOf(other));
        vm.expectRevert();
        both.open(other, before(), byThief, part, fromSignature, no());
        require(pool.balanceOf(payer) == SAVED - PART, "shares went");
    }

    function test_too_little_in_the_wallet_by_then_and_each_part_is_where_it_was() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        vm.prank(payer);
        ITransfers(address(usdc)).transfer(partner, 1);
        vm.expectRevert();
        both.open(terms, before(), signature, part, fromSignature, permit);
        require(usdc.balanceOf(payer) == FREE - 1 && pool.balanceOf(payer) == SAVED && pay.held() == 0, "something moved");
    }

    function test_a_pool_that_lost_something_since_pays_nothing() public {
        pool.lose(101);
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        vm.expectRevert("together: too many shares");
        both.open(terms, before(), signature, part, fromSignature, permit);
        untouched();
    }

    function test_a_pool_that_lies_pays_nothing() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        PayTogether.Permit memory permit = allowed();
        pool.paysShort();
        vm.expectRevert("together: wrong amount came out");
        both.open(terms, before(), signature, part, fromSignature, permit);
        pool.otherDollars();
        vm.expectRevert("together: other dollars");
        both.open(terms, before(), signature, part, fromSignature, permit);
        untouched();
    }

    function test_a_pool_that_calls_back_gets_nothing_in() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        // With enough in the wallet, each of these would go through if it were let in.
        usdc.mint(payer, AMOUNT);
        PayTogether.Permit memory permit = allowed();
        pool.callBack(address(pay), abi.encodeCall(pay.open, (terms, before(), signature, "")));
        both.open(terms, before(), signature, part, fromSignature, permit);
        require(!pool.wentThrough(), "let in by the payment contract");
        require(usdc.balanceOf(payer) == FREE + PART && pay.held() == AMOUNT, "once");

        PayOnce.Terms memory other = terms;
        other.purpose = keccak256("the next dinner");
        PayOnce.Terms memory third = terms;
        third.purpose = keccak256("the one inside it");
        bytes memory inside = abi.encodeCall(both.open, (third, before(), payment(third), part, partBy(PAYER, third, part), no()));
        pool.callBack(address(both), inside);
        both.open(other, before(), payment(other), part, partBy(PAYER, other, part), no());
        require(!pool.wentThrough(), "let in here");
        require(pool.balanceOf(payer) == SAVED - 2 * PART && pay.held() == 2 * AMOUNT, "twice");
        empty();
    }

    function test_somebody_who_hands_in_the_permit_first_stops_nothing() public {
        PayTogether.Permit memory p = allowed();
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        pool.permit(payer, address(both), type(uint256).max, p.deadline, p.v, p.r, p.s);
        both.open(terms, before(), signature, part, fromSignature, p);
        require(pay.held() == AMOUNT, "held");
    }

    function test_not_allowed_or_for_another_guard_or_of_another_size_it_does_not_go() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        vm.expectRevert("pool: not allowed");
        both.open(terms, before(), signature, part, fromSignature, no());
        PayOnce.Terms memory other = terms;
        other.guard = address(0);
        vm.expectRevert("together: not for here");
        both.open(other, before(), signature, part, fromSignature, no());
        PayTogether.FromSavings memory size = part;
        size.amount = 0;
        vm.expectRevert("together: bad amount");
        both.open(terms, before(), signature, size, fromSignature, no());
        size.amount = AMOUNT + 1;
        vm.expectRevert("together: bad amount");
        both.open(terms, before(), signature, size, fromSignature, no());
        untouched();
    }

    function test_too_late_it_never_goes() public {
        bytes memory signature = payment(terms);
        bytes memory fromSignature = partBy(PAYER, terms, part);
        uint256 end = before();
        PayTogether.Permit memory permit = allowed();
        vm.warp(end);
        vm.expectRevert();
        both.open(terms, end, signature, part, fromSignature, permit);
        untouched();
    }

    function test_a_real_network_is_refused() public {
        vm.chainId(8453);
        vm.expectRevert("together: not this network");
        new PayTogether(pay);
    }

    /// Whatever the two parts are, they come to the payment, to the last unit.
    function testFuzz_the_parts_come_to_the_payment(uint256 amount, uint256 fromSavings) public {
        amount = 1 + amount % (FREE + SAVED);
        uint256 least = amount > FREE ? amount - FREE : 1;
        uint256 most = amount < SAVED ? amount : SAVED;
        fromSavings = least + fromSavings % (most - least + 1);
        terms.amount = amount;
        part.amount = fromSavings;
        part.mostShares = fromSavings;
        goes();
        require(usdc.balanceOf(payer) == FREE + fromSavings - amount, "the wallet's part");
        require(pool.balanceOf(payer) == SAVED - fromSavings && pay.held() == amount, "the savings' part");
        empty();
    }
}
