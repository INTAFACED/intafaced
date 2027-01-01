// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IDollars, IGuard, PayOnce} from "../contracts/PayOnce.sol";
import {WithUsdc} from "./Usdc.sol";

contract Guard is IGuard {
    PayOnce private immutable pay;
    address private immutable owner;
    bool public off;
    mapping(bytes32 => bool) public spent;

    constructor(PayOnce pay_, address owner_) {
        (pay, owner) = (pay_, owner_);
    }

    function freeze() external {
        off = true;
    }

    function spend(bytes32 id, address, uint256 amount, bytes calldata proof) external returns (address) {
        require(msg.sender == address(pay) && !off && amount <= 50_000_000, "guard: no");
        require(!spent[id], "guard: twice");
        spent[id] = true;
        return proof.length == 0 ? owner : abi.decode(proof, (address));
    }
}

/// Says yes, and uses the moment for calls of its own.
contract CallsBack is IGuard {
    uint256 public went;

    function spend(bytes32, address, uint256, bytes calldata proof) external returns (address payer) {
        bytes[] memory calls;
        (payer, calls) = abi.decode(proof, (address, bytes[]));
        for (uint256 i; i < calls.length; i++) {
            (bool ok,) = msg.sender.call(calls[i]);
            if (ok) went++;
        }
    }
}

/// Everything that signs for these tests.
abstract contract WithPayOnce is WithUsdc {
    uint256 internal constant LONGEST = 31 days;
    uint256 internal constant REFUNDS = 90 days;
    address internal constant HOUSE = address(0x40);

    function newPay() internal returns (PayOnce) {
        return new PayOnce(IDollars(address(usdc)), HOUSE, LONGEST, REFUNDS);
    }

    function openWith(PayOnce pay, uint256 key, PayOnce.Terms memory t) internal returns (bytes32 id) {
        id = pay.idOf(t);
        uint256 before = block.timestamp + 1 hours;
        return pay.open(t, before, depositTo(address(pay), key, t.amount, before, id), "");
    }

    /// Every call that changes something, signed by everybody it takes: on the payment that is being opened, on another one, and a new one.
    function everyCall(PayOnce pay, uint256 partner, PayOnce.Terms memory t, bytes32 other, uint256 newPayer)
        internal
        view
        returns (bytes[] memory calls)
    {
        bytes32 id = pay.idOf(t);
        calls = new bytes[](9);
        calls[0] = abi.encodeCall(pay.giveBack, (id, ""));
        calls[1] = abi.encodeCall(pay.giveBack, (id, signed(partner, pay.notPaidDigest(id))));
        calls[2] = abi.encodeCall(pay.take, (id, signed(partner, pay.paidDigest(id))));
        calls[3] = allBack(pay, partner, id, t);
        calls[4] = abi.encodeCall(pay.collect, (id));
        calls[5] = abi.encodeCall(pay.giveBack, (other, signed(partner, pay.notPaidDigest(other))));
        calls[6] = abi.encodeCall(pay.take, (other, signed(partner, pay.paidDigest(other))));
        calls[7] = abi.encodeCall(pay.collect, (other));
        calls[8] = oneMore(pay, newPayer, PayOnce.Terms(vm.addr(newPayer), t.partner, address(0), 1, 0, id, 0));
    }

    function allBack(PayOnce pay, uint256 partner, bytes32 id, PayOnce.Terms memory t) private view returns (bytes memory) {
        uint256 before = block.timestamp + 1 hours;
        bytes memory signature = depositTo(address(pay), partner, t.amount - t.ours, before, pay.refundIdOf(id, t.amount));
        return abi.encodeCall(pay.refund, (id, t.amount, before, signature));
    }

    function oneMore(PayOnce pay, uint256 payer, PayOnce.Terms memory t) private view returns (bytes memory) {
        uint256 before = block.timestamp + 1 hours;
        return abi.encodeCall(pay.open, (t, before, depositTo(address(pay), payer, t.amount, before, pay.idOf(t)), ""));
    }

    function refundWith(PayOnce pay, uint256 partner, bytes32 id, uint256 back) internal view returns (bytes memory) {
        return depositTo(address(pay), partner, back - pay.oursIn(id, back), block.timestamp + 1 hours, pay.refundIdOf(id, back));
    }
}

contract PayOnceTest is WithPayOnce {
    uint256 private constant PAYER = 0xa11ce;
    uint256 private constant PARTNER = 0x9a;
    uint256 private constant THIEF = 0xbad;
    uint256 private constant START = 100_000_000;
    uint256 private constant AMOUNT = 16_520_000;
    uint256 private constant OURS = 320_001;

    PayOnce private pay;
    address private payer;
    address private partner;
    PayOnce.Terms private terms;

    function setUp() public {
        setUpUsdc();
        pay = newPay();
        (payer, partner) = (vm.addr(PAYER), vm.addr(PARTNER));
        usdc.mint(payer, START);
        terms = PayOnce.Terms(payer, partner, address(0), AMOUNT, OURS, keccak256("a coffee"), block.timestamp + 1 hours);
    }

    function hold() private returns (bytes32) {
        return openWith(pay, PAYER, terms);
    }

    function paid(uint256 key, bytes32 id) private view returns (bytes memory) {
        return signed(key, pay.paidDigest(id));
    }

    function notPaid(uint256 key, bytes32 id) private view returns (bytes memory) {
        return signed(key, pay.notPaidDigest(id));
    }

    function has(address who) private view returns (uint256) {
        return usdc.balanceOf(who);
    }

    function test_the_partner_is_paid_once_and_our_part_waits() public {
        bytes32 id = hold();
        require(has(payer) == START - AMOUNT && pay.held() == AMOUNT, "held");
        bytes memory signature = paid(PARTNER, id);
        bytes memory byThief = paid(THIEF, id);
        vm.expectRevert("pay: not the partner");
        pay.take(id, byThief);
        // Whoever hands it in, it goes to the partner.
        vm.prank(vm.addr(THIEF));
        pay.take(id, signature);
        require(has(partner) == AMOUNT - OURS && pay.held() == 0 && pay.ours() == OURS, "paid");
        vm.expectRevert("pay: not waiting");
        pay.take(id, signature);
        bytes memory no = notPaid(PARTNER, id);
        vm.expectRevert("pay: not waiting");
        pay.giveBack(id, no);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert("pay: not waiting");
        pay.giveBack(id, "");
    }

    function test_the_partner_says_no_and_a_late_yes_changes_nothing() public {
        bytes32 id = hold();
        bytes memory yes = paid(PARTNER, id);
        bytes memory no = notPaid(PARTNER, id);
        bytes memory byThief = notPaid(THIEF, id);
        vm.expectRevert("pay: still waiting");
        pay.giveBack(id, byThief);
        // Their yes is no no.
        vm.expectRevert("pay: still waiting");
        pay.giveBack(id, yes);
        pay.giveBack(id, no);
        require(has(payer) == START && has(address(pay)) == 0 && pay.held() == 0, "all back");
        vm.expectRevert("pay: not waiting");
        pay.take(id, yes);
        vm.expectRevert("pay: not waiting");
        pay.giveBack(id, no);
    }

    function test_everybody_silent_and_it_comes_back() public {
        bytes32 id = hold();
        vm.warp(terms.until - 1);
        vm.expectRevert("pay: still waiting");
        pay.giveBack(id, "");
        vm.warp(terms.until);
        bytes memory late = paid(PARTNER, id);
        vm.expectRevert("pay: too late");
        pay.take(id, late);
        vm.prank(vm.addr(THIEF));
        pay.giveBack(id, "");
        require(has(payer) == START && has(address(pay)) == 0, "all back");
    }

    function test_opened_once_and_only_as_it_was_signed(uint256 less) public {
        bytes32 id = pay.idOf(terms);
        bytes memory signature = depositTo(address(pay), PAYER, AMOUNT, terms.until, id);
        PayOnce.Terms memory other = terms;
        other.partner = vm.addr(THIEF);
        refused(other, signature);
        other = terms;
        other.amount = OURS + 1 + (less % (AMOUNT - OURS - 1));
        refused(other, signature);
        other = terms;
        other.ours = OURS + 1;
        refused(other, signature);
        other = terms;
        other.purpose = keccak256("two coffees");
        refused(other, signature);
        other = terms;
        other.until += 1;
        refused(other, signature);
        other = terms;
        other.guard = address(0x1);
        refused(other, signature);
        // Around the contract the money would arrive without a payment.
        vm.expectRevert("FiatTokenV2: caller must be the payee");
        usdc.receiveWithAuthorization(payer, address(pay), AMOUNT, 0, terms.until, id, signature);
        pay.open(terms, terms.until, signature, "");
        vm.expectRevert("pay: exists");
        pay.open(terms, terms.until, signature, "");
        pay.giveBack(id, notPaid(PARTNER, id));
        vm.expectRevert("pay: exists");
        pay.open(terms, terms.until, signature, "");
    }

    function refused(PayOnce.Terms memory t, bytes memory signature) private {
        vm.expectRevert("FiatTokenV2: invalid signature");
        pay.open(t, terms.until, signature, "");
    }

    function test_refunds_bring_our_part_back_too() public {
        bytes32 id = hold();
        bytes memory early = refundWith(pay, PARTNER, id, 1);
        vm.expectRevert("pay: no refund");
        pay.refund(id, 1, block.timestamp + 1 hours, early);
        pay.take(id, paid(PARTNER, id));
        uint256 first = 5_000_003;
        bytes memory signature = refundWith(pay, PARTNER, id, first);
        uint256 validBefore = block.timestamp + 1 hours;
        pay.refund(id, first, validBefore, signature);
        require(has(payer) == START - AMOUNT + first, "a part is back");
        // The same one again, and the same amount once more with a new signature.
        vm.expectRevert();
        pay.refund(id, first, validBefore, signature);
        pay.refund(id, first, validBefore, refundWith(pay, PARTNER, id, first));
        uint256 rest = AMOUNT - 2 * first;
        bytes memory tooMuch = refundWith(pay, PARTNER, id, rest + 1);
        vm.expectRevert("pay: bad amount");
        pay.refund(id, rest + 1, validBefore, tooMuch);
        bytes memory byThief = refundWith(pay, THIEF, id, rest);
        vm.expectRevert("FiatTokenV2: invalid signature");
        pay.refund(id, rest, validBefore, byThief);
        pay.refund(id, rest, validBefore, refundWith(pay, PARTNER, id, rest));
        require(has(payer) == START && has(partner) == 0 && has(address(pay)) == 0 && pay.ours() == 0, "nobody keeps a thing");
        vm.warp(block.timestamp + REFUNDS);
        pay.collect(id);
        require(has(HOUSE) == 0, "nothing is ours");
    }

    function test_our_part_goes_home_once_when_nothing_can_come_back() public {
        bytes32 id = hold();
        vm.expectRevert("pay: nothing here");
        pay.collect(id);
        pay.take(id, paid(PARTNER, id));
        pay.refund(id, 5_000_003, block.timestamp + 1 hours, refundWith(pay, PARTNER, id, 5_000_003));
        vm.expectRevert("pay: still refundable");
        pay.collect(id);
        vm.warp(block.timestamp + REFUNDS);
        bytes memory late = refundWith(pay, PARTNER, id, 1);
        vm.expectRevert("pay: too late");
        pay.refund(id, 1, block.timestamp + 1 hours, late);
        pay.collect(id);
        require(has(HOUSE) == OURS - OURS * 5_000_003 / AMOUNT && has(address(pay)) == 0, "ours is home");
        vm.expectRevert("pay: nothing here");
        pay.collect(id);
    }

    function test_a_guard_has_to_agree_in_the_same_step() public {
        Guard guard = new Guard(pay, payer);
        terms.guard = address(guard);
        bytes32 id = pay.idOf(terms);
        bytes memory signature = depositTo(address(pay), PAYER, AMOUNT, terms.until, id);
        vm.expectRevert("pay: guard says no");
        pay.open(terms, terms.until, signature, abi.encode(vm.addr(THIEF)));
        require(has(payer) == START && !guard.spent(id), "nothing happened");
        pay.open(terms, terms.until, signature, "");
        require(guard.spent(id) && pay.held() == AMOUNT, "held");
        guard.freeze();
        terms.purpose = keccak256("another");
        bytes32 next = pay.idOf(terms);
        signature = depositTo(address(pay), PAYER, AMOUNT, terms.until, next);
        vm.expectRevert("guard: no");
        pay.open(terms, terms.until, signature, "");
        require(has(payer) == START - AMOUNT, "the second never left");
        // What was agreed to before is paid all the same.
        pay.take(id, paid(PARTNER, id));
    }

    function test_with_nothing_to_wait_for_the_shop_has_it_at_once() public {
        Guard guard = new Guard(pay, payer);
        (terms.until, terms.guard) = (0, address(guard));
        bytes32 id = hold();
        require(has(partner) == AMOUNT - OURS && pay.held() == 0 && pay.ours() == OURS, "paid at once");
        vm.expectRevert("pay: not waiting");
        pay.giveBack(id, "");
        pay.refund(id, AMOUNT, block.timestamp + 1 hours, refundWith(pay, PARTNER, id, AMOUNT));
        require(has(payer) == START && has(address(pay)) == 0, "all back");
        guard.freeze();
        terms.purpose = keccak256("another");
        bytes32 next = pay.idOf(terms);
        bytes memory signature = depositTo(address(pay), PAYER, AMOUNT, block.timestamp + 1, next);
        vm.expectRevert("guard: no");
        pay.open(terms, block.timestamp + 1, signature, "");
        require(has(payer) == START, "nothing left");
    }

    function test_a_guard_that_calls_back_changes_nothing() public {
        // Somebody else's dollars wait here, and somebody's were paid.
        uint256 other = 0xb0b;
        usdc.mint(vm.addr(other), START);
        PayOnce.Terms memory t = terms;
        t.payer = vm.addr(other);
        bytes32 waits = openWith(pay, other, t);
        CallsBack guard = new CallsBack();
        usdc.mint(partner, AMOUNT);
        (terms.guard, terms.until) = (address(guard), 0);
        openCalled(waits, other);
        require(has(partner) == 2 * AMOUNT - OURS && has(payer) == START - AMOUNT, "paid once");
        terms.until = block.timestamp + 1 hours;
        terms.purpose = keccak256("one that waits");
        bytes32 id = openCalled(waits, other);
        (,, PayOnce.State state,,,,,,) = pay.payments(id);
        require(state == PayOnce.State.Held && pay.held() == 2 * AMOUNT && pay.ours() == OURS, "waits");
        require(guard.went() == 0, "one of them went through");
        require(has(address(pay)) == 2 * AMOUNT + OURS && has(vm.addr(other)) == START - AMOUNT, "everything is there");
        // Afterwards it goes on as always.
        pay.take(id, paid(PARTNER, id));
        pay.giveBack(waits, notPaid(PARTNER, waits));
        require(has(vm.addr(other)) == START, "theirs is back");
    }

    function openCalled(bytes32 other, uint256 newPayer) private returns (bytes32 id) {
        id = pay.idOf(terms);
        uint256 before = block.timestamp + 1 hours;
        bytes memory proof = abi.encode(payer, everyCall(pay, PARTNER, terms, other, newPayer));
        pay.open(terms, before, depositTo(address(pay), PAYER, AMOUNT, before, id), proof);
    }

    function test_bad_terms_are_refused() public {
        PayOnce.Terms memory t = terms;
        t.amount = 0;
        bad(t, "pay: bad amount");
        t.amount = OURS;
        bad(t, "pay: bad amount");
        t = terms;
        t.amount = uint256(type(uint128).max) + 1;
        bad(t, "pay: bad amount");
        t = terms;
        t.partner = address(0);
        bad(t, "pay: bad partner");
        t.partner = address(pay);
        bad(t, "pay: bad partner");
        t.partner = address(usdc);
        bad(t, "pay: bad partner");
        t.partner = payer;
        bad(t, "pay: bad payer");
        t = terms;
        t.payer = address(pay);
        bad(t, "pay: bad payer");
        t = terms;
        t.until = block.timestamp;
        bad(t, "pay: too late");
        t.until = block.timestamp + LONGEST + 1;
        bad(t, "pay: waits too long");
    }

    function bad(PayOnce.Terms memory t, string memory why) private {
        vm.expectRevert(bytes(why));
        pay.open(t, block.timestamp + 1, new bytes(65), "");
    }

    function test_a_word_fits_one_payment_one_contract_and_one_chain() public {
        bytes32 id = hold();
        PayOnce second = newPay();
        bytes32 other = openWith(second, PAYER, terms);
        require(other != id, "ids differ");
        bytes memory yes = paid(PARTNER, id);
        vm.expectRevert("pay: not the partner");
        second.take(other, yes);
        vm.chainId(8453);
        vm.expectRevert("pay: not the partner");
        pay.take(id, yes);
    }
}

/// Pays, answers, refunds, waits and tries to steal, in any order.
contract Crowd is WithPayOnce {
    struct Made {
        bytes32 id;
        uint256 payer;
        uint256 amount;
        uint256 ours;
        uint256 until;
        uint256 refunded;
        uint256 refundsUntil;
        // 0 held, 1 paid, 2 back, 3 collected
        uint8 state;
    }

    PayOnce public immutable pay;
    CallsBack public immutable meddler = new CallsBack();
    Made[] public made;
    uint256 public stray;
    uint256 private constant PARTNER = 0x9a;
    mapping(uint256 => uint256) public out;

    constructor(PayOnce pay_) {
        pay = pay_;
    }

    function count() external view returns (uint256) {
        return made.length;
    }

    function open(uint256 who, uint256 amount, uint256 share, uint256 life) external {
        uint256 payer = 1 + (who % 3);
        amount = 1 + (amount % 1_000_000);
        uint256 ours = share % amount;
        uint256 until = life % 4 == 0 ? 0 : block.timestamp + 1 + (life % 30 days);
        PayOnce.Terms memory t =
            PayOnce.Terms(vm.addr(payer), vm.addr(PARTNER), address(0), amount, ours, bytes32(made.length), until);
        bool now_ = until == 0;
        made.push(Made(made.length % 2 == 0 ? openWith(pay, payer, t) : meddled(t, payer), payer, amount, ours, until, 0, now_ ? block.timestamp + REFUNDS : 0, now_ ? 1 : 0));
        out[payer] += amount;
    }

    /// Every second payment has a guard that tries everything in the middle of it.
    function meddled(PayOnce.Terms memory t, uint256 payer) private returns (bytes32 id) {
        t.guard = address(meddler);
        id = pay.idOf(t);
        uint256 before = block.timestamp + 1 hours;
        bytes memory proof = abi.encode(t.payer, everyCall(pay, PARTNER, t, made[t.amount % made.length].id, 1 + (payer % 3)));
        pay.open(t, before, depositTo(address(pay), payer, t.amount, before, id), proof);
    }

    function take(uint256 which) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        try pay.take(m.id, signed(0xbad, pay.paidDigest(m.id))) {
            revert("stolen");
        } catch {}
        bool may = m.state == 0 && block.timestamp < m.until;
        try pay.take(m.id, signed(PARTNER, pay.paidDigest(m.id))) {
            require(may, "paid twice or late");
            (m.state, m.refundsUntil) = (1, block.timestamp + REFUNDS);
        } catch {
            require(!may, "a good yes was refused");
        }
    }

    function giveBack(uint256 which, bool said) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        bool may = m.state == 0 && (said || block.timestamp >= m.until);
        try pay.giveBack(m.id, said ? signed(PARTNER, pay.notPaidDigest(m.id)) : bytes("")) {
            require(may, "back twice or too early");
            m.state = 2;
            out[m.payer] -= m.amount;
        } catch {
            require(!may, "a good no was refused");
        }
    }

    function refund(uint256 which, uint256 back) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        back = back % (m.amount + 2);
        bool may = m.state == 1 && block.timestamp < m.refundsUntil && back > 0 && back <= m.amount - m.refunded;
        bytes memory signature = may ? refundWith(pay, PARTNER, m.id, back) : new bytes(65);
        try pay.refund(m.id, back, block.timestamp + 1 hours, signature) {
            require(may, "a bad refund went through");
            m.refunded += back;
            out[m.payer] -= back;
        } catch {
            require(!may, "a good refund was refused");
        }
    }

    function collect(uint256 which) external {
        if (made.length == 0) return;
        Made storage m = made[which % made.length];
        bool may = m.state == 1 && block.timestamp >= m.refundsUntil;
        try pay.collect(m.id) {
            require(may, "collected twice or too early");
            m.state = 3;
        } catch {
            require(!may, "a good collect was refused");
        }
    }

    function strayTransfer(uint256 amount) external {
        amount %= 1_000;
        vm.prank(address(0x57a7));
        usdc.transfer(address(pay), amount);
        stray += amount;
    }

    function wait_(uint256 time) external {
        vm.warp(block.timestamp + (time % 20 days));
    }

    /// What every part has to have, worked out from nothing but what happened.
    function should() external view returns (uint256 held, uint256 ours, uint256 partner, uint256 house) {
        for (uint256 i; i < made.length; i++) {
            Made storage m = made[i];
            uint256 our = m.ours - m.ours * m.refunded / m.amount;
            if (m.state == 0) held += m.amount;
            if (m.state == 1) ours += our;
            if (m.state == 3) house += our;
            if (m.state == 1 || m.state == 3) partner += m.amount - m.refunded - our;
        }
    }
}

contract PayOnceInvariants is WithPayOnce {
    PayOnce private pay;
    Crowd private crowd;
    uint256 private constant START = 1e15;

    function setUp() public {
        setUpUsdc();
        pay = newPay();
        crowd = new Crowd(pay);
        for (uint256 i = 1; i <= 3; i++) usdc.mint(vm.addr(i), START);
        usdc.mint(address(0x57a7), START);
    }

    function targetContracts() public view returns (address[] memory list) {
        list = new address[](1);
        list[0] = address(crowd);
    }

    function check() private view {
        (uint256 held, uint256 ours, uint256 partner, uint256 house) = crowd.should();
        require(pay.held() == held && pay.ours() == ours, "what waits");
        require(usdc.balanceOf(address(pay)) == held + ours + crowd.stray(), "balance");
        require(usdc.balanceOf(vm.addr(0x9a)) == partner, "partner");
        require(usdc.balanceOf(HOUSE) == house, "house");
        require(crowd.meddler().went() == 0, "somebody got in between");
        for (uint256 i = 1; i <= 3; i++) require(usdc.balanceOf(vm.addr(i)) == START - crowd.out(i), "payer");
    }

    function invariant_every_cent_is_where_it_should_be() public view {
        check();
    }

    function test_one_missing_cent_is_noticed() public {
        crowd.open(0, 500_000, 7_000, 1 days + 1);
        crowd.take(0);
        check();
        vm.prank(vm.addr(0x9a));
        usdc.transfer(address(0xbad), 1);
        try this.checked() {
            revert("a missing cent went unnoticed");
        } catch {}
    }

    function checked() external view {
        check();
    }

    /// Whatever happened before: in the end nothing stays here.
    function afterInvariant() public {
        vm.warp(block.timestamp + LONGEST + 1);
        for (uint256 i; i < crowd.count(); i++) crowd.giveBack(i, false);
        vm.warp(block.timestamp + REFUNDS + 1);
        for (uint256 i; i < crowd.count(); i++) crowd.collect(i);
        require(pay.held() == 0 && pay.ours() == 0 && usdc.balanceOf(address(pay)) == crowd.stray(), "something stayed");
    }
}
