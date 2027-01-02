// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPayments, MoreCards} from "../contracts/MoreCards.sol";
import {PayOnce} from "../contracts/PayOnce.sol";
import {WithPayOnce} from "./PayOnce.t.sol";

interface IPermit {
    function nonces(address owner) external view returns (uint256);
    function PERMIT_TYPEHASH() external view returns (bytes32);
    function permit(address owner, address spender, uint256 value, uint256 deadline, bytes calldata signature) external;
    function transfer(address to, uint256 value) external returns (bool);
}

/// Against Circle's own USDC and the real payment contract.
contract MoreCardsTest is WithPayOnce {
    uint256 private constant OWNER = 0xa11ce;
    uint256 private constant HOLDER = 0xb0b;
    uint256 private constant STRANGER = 0x5713;
    address private constant SHOP = address(0xf1);
    uint128 private constant DOLLAR = 1_000_000;
    uint64 private constant END = 2_000_000_000;
    PayOnce private payOnce;
    MoreCards private cards;
    address private owner;
    address private holder;

    function setUp() public {
        setUpUsdc();
        payOnce = newPay();
        cards = new MoreCards(IPayments(address(payOnce)));
        (owner, holder) = (vm.addr(OWNER), vm.addr(HOLDER));
        usdc.mint(owner, 1_000 * DOLLAR);
        usdc.mint(holder, 7 * DOLLAR);
    }

    function termsOf(address holds, uint128 limit, uint64 version, uint256 slot) private view returns (MoreCards.Terms memory) {
        return MoreCards.Terms(owner, bytes32(slot), holds, limit, version, END);
    }

    function make(address holds, uint128 limit, uint256 slot) private returns (bytes32) {
        MoreCards.Terms memory t = termsOf(holds, limit, 0, slot);
        return cards.set(t, signed(OWNER, cards.termsDigest(t)));
    }

    function leave(uint256 key, uint256 value) private view returns (bytes memory) {
        address who = vm.addr(key);
        IPermit token = IPermit(address(usdc));
        bytes32 words = keccak256(abi.encode(token.PERMIT_TYPEHASH(), who, address(cards), value, token.nonces(who), uint256(END)));
        return signed(key, keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), words)));
    }

    function share(uint128 limit, uint256 slot) private returns (bytes32) {
        MoreCards.Terms memory t = termsOf(holder, limit, 0, slot);
        return cards.share(t, signed(OWNER, cards.termsDigest(t)), 10_000 * DOLLAR, END, leave(OWNER, 10_000 * DOLLAR));
    }

    function sale(address payer, uint256 amount, uint256 number) private view returns (IPayments.Terms memory) {
        return IPayments.Terms(payer, SHOP, address(cards), amount, 0, bytes32(number), 0);
    }

    function proofOf(bytes32 card, uint256 key, IPayments.Terms memory t, bool asked) private view returns (bytes memory) {
        bytes32 id = idOf(t);
        bytes memory yes;
        if (asked) yes = signed(OWNER, cards.approvalDigest(card, id, t.partner, t.amount, END));
        return abi.encode(MoreCards.Proof(card, END, signed(key, cards.paymentDigest(card, id, t.partner, t.amount, END)), yes));
    }

    function idOf(IPayments.Terms memory t) private view returns (bytes32) {
        return IPayments(address(payOnce)).idOf(t);
    }

    function dollars(uint256 key, IPayments.Terms memory t) private view returns (bytes memory) {
        return depositTo(address(payOnce), key, t.amount, END, idOf(t));
    }

    /// A payment with a card for one purchase: straight into the payment contract, as with the everyday card.
    function buy(bytes32 card, uint256 amount, uint256 number) private {
        IPayments.Terms memory t = sale(owner, amount, number);
        bytes memory proof = proofOf(card, OWNER, t, false);
        bytes memory signature = dollars(OWNER, t);
        IPayments(address(payOnce)).open(t, END, signature, proof);
    }

    function spendShared(bytes32 card, uint256 amount, uint256 number, bool asked) private {
        IPayments.Terms memory t = sale(holder, amount, number);
        bytes memory proof = proofOf(card, HOLDER, t, asked);
        bytes memory signature = dollars(HOLDER, t);
        cards.pay(t, END, signature, proof);
    }

    function fails(bytes4 reason) private {
        vm.expectRevert(abi.encodeWithSelector(reason));
    }

    function refuses(bytes4 reason, bytes32 card, uint256 amount, uint256 number, bool asked) private {
        IPayments.Terms memory t = sale(holder, amount, number);
        bytes memory proof = proofOf(card, HOLDER, t, asked);
        bytes memory signature = dollars(HOLDER, t);
        uint256 before = usdc.balanceOf(owner);
        fails(reason);
        cards.pay(t, END, signature, proof);
        require(usdc.balanceOf(owner) == before && usdc.balanceOf(holder) == 7 * DOLLAR, "money moved");
    }

    function endIt(uint256 slot) private {
        cards.end(owner, bytes32(slot), signed(OWNER, cards.endDigest(cards.idOf(owner, bytes32(slot)))));
    }

    function testACardForOnePurchasePaysOnceAndNeverAgain() public {
        bytes32 card = make(owner, 20 * DOLLAR, 1);
        // Both are signed before either of them arrives.
        IPayments.Terms memory second = sale(owner, DOLLAR, 2);
        bytes memory proof = proofOf(card, OWNER, second, false);
        bytes memory signature = dollars(OWNER, second);
        buy(card, 3 * DOLLAR, 1);
        fails(MoreCards.Over.selector);
        IPayments(address(payOnce)).open(second, END, signature, proof);
        vm.warp(block.timestamp + 2 days);
        fails(MoreCards.Over.selector);
        IPayments(address(payOnce)).open(second, END, signature, proof);
        require(cards.read(card).over && usdc.balanceOf(SHOP) == 3 * DOLLAR && usdc.balanceOf(owner) == 997 * DOLLAR);
        MoreCards.Terms memory t = termsOf(owner, 20 * DOLLAR, 1, 1);
        bytes memory again = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.Over.selector);
        cards.set(t, again);
    }

    function testAPurchaseThatFailsLeavesTheCardAsItWas() public {
        bytes32 card = make(owner, 20 * DOLLAR, 1);
        IPayments.Terms memory t = sale(owner, 20 * DOLLAR + 1, 1);
        bytes memory proof = proofOf(card, OWNER, t, false);
        bytes memory signature = dollars(OWNER, t);
        fails(MoreCards.OverLimit.selector);
        IPayments(address(payOnce)).open(t, END, signature, proof);
        require(!cards.read(card).over);
        buy(card, 20 * DOLLAR, 2);
    }

    function testACardForOnePurchaseKeepsItsTermsAndNeverPaysThroughPay() public {
        bytes32 card = make(owner, 20 * DOLLAR, 1);
        MoreCards.Terms memory t = termsOf(owner, 50 * DOLLAR, 1, 1);
        bytes memory signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.InvalidTerms.selector);
        cards.set(t, signature);
        t = termsOf(holder, 20 * DOLLAR, 1, 1);
        signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.InvalidTerms.selector);
        cards.set(t, signature);
        IPayments.Terms memory one = sale(owner, DOLLAR, 1);
        bytes memory proof = proofOf(card, OWNER, one, false);
        signature = dollars(OWNER, one);
        fails(MoreCards.InvalidTerms.selector);
        cards.pay(one, END, signature, proof);
    }

    function testASharedCardPaysOutOfTheOwnersWalletAlone() public {
        bytes32 card = share(50 * DOLLAR, 1);
        spendShared(card, 30 * DOLLAR, 1, false);
        spendShared(card, 20 * DOLLAR, 2, false);
        require(usdc.balanceOf(owner) == 950 * DOLLAR && usdc.balanceOf(holder) == 7 * DOLLAR && usdc.balanceOf(SHOP) == 50 * DOLLAR);
        require(usdc.balanceOf(address(cards)) == 0 && usdc.balanceOf(address(payOnce)) == 0 && cards.read(card).spent == 50 * DOLLAR);
        refuses(MoreCards.OverLimit.selector, card, 1, 3, false);
        // The next day, by the clock in UTC.
        vm.warp((block.timestamp / 1 days + 1) * 1 days);
        require(cards.read(card).spent == 0);
        spendShared(card, 50 * DOLLAR, 3, false);
    }

    function testAboveTheLimitTheOwnersYesIsForThatOnePaymentAlone() public {
        bytes32 card = share(50 * DOLLAR, 1);
        refuses(MoreCards.OverLimit.selector, card, 80 * DOLLAR, 1, false);
        IPayments.Terms memory t = sale(holder, 80 * DOLLAR, 1);
        bytes32 id = idOf(t);
        bytes memory mine = signed(HOLDER, cards.paymentDigest(card, id, SHOP, t.amount, END));
        bytes memory signature = dollars(HOLDER, t);
        // The holder's own yes, and a yes to another amount.
        bytes memory proof = abi.encode(MoreCards.Proof(card, END, mine, signed(HOLDER, cards.approvalDigest(card, id, SHOP, t.amount, END))));
        fails(MoreCards.WrongSignature.selector);
        cards.pay(t, END, signature, proof);
        proof = abi.encode(MoreCards.Proof(card, END, mine, signed(OWNER, cards.approvalDigest(card, id, SHOP, 79 * DOLLAR, END))));
        fails(MoreCards.WrongSignature.selector);
        cards.pay(t, END, signature, proof);
        spendShared(card, 80 * DOLLAR, 1, true);
        // The same yes again, and none of it counted as spent without asking.
        proof = proofOf(card, HOLDER, t, true);
        vm.expectRevert(bytes("pay: exists"));
        cards.pay(t, END, signature, proof);
        require(cards.read(card).spent == 0 && usdc.balanceOf(owner) == 920 * DOLLAR);
        spendShared(card, 50 * DOLLAR, 2, false);
    }

    function testALateYesPaysNothing() public {
        bytes32 card = share(50 * DOLLAR, 1);
        vm.warp(END);
        IPayments.Terms memory t = sale(holder, 80 * DOLLAR, 1);
        bytes memory proof = proofOf(card, HOLDER, t, true);
        bytes memory signature = depositTo(address(payOnce), HOLDER, t.amount, uint256(END) + 1 hours, idOf(t));
        fails(MoreCards.Expired.selector);
        cards.pay(t, uint256(END) + 1 hours, signature, proof);
    }

    function testAnEndedCardIsOverForEverybodyEvenBeforeItIsMade() public {
        bytes32 card = share(50 * DOLLAR, 1);
        bytes32 other = share(50 * DOLLAR, 2);
        bytes memory wrong = signed(HOLDER, cards.endDigest(card));
        fails(MoreCards.WrongSignature.selector);
        cards.end(owner, bytes32(uint256(1)), wrong);
        endIt(1);
        endIt(1);
        refuses(MoreCards.Over.selector, card, DOLLAR, 1, false);
        refuses(MoreCards.Over.selector, card, DOLLAR, 1, true);
        MoreCards.Terms memory t = termsOf(holder, 90 * DOLLAR, 1, 1);
        bytes memory signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.Over.selector);
        cards.set(t, signature);
        spendShared(other, DOLLAR, 1, false);
        endIt(3);
        t = termsOf(holder, DOLLAR, 0, 3);
        signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.Over.selector);
        cards.set(t, signature);
    }

    function testOnlyTheOwnerChangesTheLimitAndNobodyTheHolder() public {
        bytes32 card = share(50 * DOLLAR, 1);
        spendShared(card, 40 * DOLLAR, 1, false);
        MoreCards.Terms memory t = termsOf(holder, 30 * DOLLAR, 1, 1);
        bytes memory signature = signed(HOLDER, cards.termsDigest(t));
        fails(MoreCards.WrongSignature.selector);
        cards.set(t, signature);
        signature = signed(OWNER, cards.termsDigest(t));
        cards.set(t, signature);
        refuses(MoreCards.OverLimit.selector, card, 1, 2, false);
        fails(MoreCards.WrongVersion.selector);
        cards.set(t, signature);
        t = termsOf(vm.addr(STRANGER), 30 * DOLLAR, 2, 1);
        signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.InvalidTerms.selector);
        cards.set(t, signature);
        t = termsOf(owner, 30 * DOLLAR, 2, 1);
        signature = signed(OWNER, cards.termsDigest(t));
        fails(MoreCards.InvalidTerms.selector);
        cards.set(t, signature);
    }

    /// Everything somebody else could try to have the owner's dollars with a card that exists.
    function testNobodyElseGetsAtTheOwnersDollars() public {
        bytes32 card = share(50 * DOLLAR, 1);
        IPayments.Terms memory t = sale(holder, DOLLAR, 1);
        bytes memory proof = proofOf(card, HOLDER, t, false);
        bytes memory signature = dollars(HOLDER, t);
        // Past `pay`, the holder's own dollars would have paid.
        fails(MoreCards.NotAllowed.selector);
        IPayments(address(payOnce)).open(t, END, signature, proof);
        bytes32 id = idOf(t);
        fails(MoreCards.PaymentContractOnly.selector);
        cards.spend(id, SHOP, DOLLAR, proof);
        // Another shop, another amount, without our word, and one that could come back to the holder.
        IPayments.Terms memory x = sale(holder, DOLLAR, 1);
        x.partner = address(0xf2);
        reverts(x, HOLDER, proof, MoreCards.WrongSignature.selector);
        x = sale(holder, 2 * DOLLAR, 1);
        reverts(x, HOLDER, proof, MoreCards.WrongSignature.selector);
        x = sale(holder, DOLLAR, 1);
        x.guard = address(0);
        reverts(x, HOLDER, proof, MoreCards.InvalidTerms.selector);
        x = sale(holder, DOLLAR, 1);
        x.until = block.timestamp + 1 hours;
        reverts(x, HOLDER, proof, MoreCards.InvalidTerms.selector);
        // Somebody else as the payer, and with somebody else's signature for the card.
        reverts(sale(vm.addr(STRANGER), DOLLAR, 1), STRANGER, proof, MoreCards.InvalidTerms.selector);
        x = sale(holder, DOLLAR, 1);
        reverts(x, HOLDER, proofOf(card, STRANGER, x, false), MoreCards.WrongSignature.selector);
        // The owner as the shop: nothing but a round trip.
        x.partner = owner;
        reverts(x, HOLDER, proofOf(card, HOLDER, x, false), MoreCards.InvalidTerms.selector);
        // A card that doesn't exist.
        reverts(t, HOLDER, proofOf(bytes32(uint256(9)), HOLDER, t, false), MoreCards.InvalidTerms.selector);
        cards.pay(t, END, signature, proof);
        require(usdc.balanceOf(owner) == 999 * DOLLAR);
    }

    function reverts(IPayments.Terms memory t, uint256 key, bytes memory proof, bytes4 reason) private {
        bytes memory signature = dollars(key, t);
        uint256 before = usdc.balanceOf(owner);
        fails(reason);
        cards.pay(t, END, signature, proof);
        require(usdc.balanceOf(owner) == before);
    }

    function testWithoutTheOwnersLeaveOrDollarsNothingMoves() public {
        MoreCards.Terms memory t = termsOf(holder, 50 * DOLLAR, 0, 1);
        bytes memory signature = signed(OWNER, cards.termsDigest(t));
        bytes memory forged = leave(HOLDER, 10_000 * DOLLAR);
        fails(MoreCards.NotAllowed.selector);
        cards.share(t, signature, 10_000 * DOLLAR, END, forged);
        // Somebody brought the leave before us: it still works.
        bytes memory real = leave(OWNER, 10_000 * DOLLAR);
        IPermit(address(usdc)).permit(owner, address(cards), 10_000 * DOLLAR, END, real);
        bytes32 card = cards.share(t, signature, 10_000 * DOLLAR, END, real);
        vm.prank(owner);
        IPermit(address(usdc)).transfer(address(0xdead), 1_000 * DOLLAR - 5);
        IPayments.Terms memory one = sale(holder, 6, 1);
        bytes memory proof = proofOf(card, HOLDER, one, false);
        bytes memory mine = dollars(HOLDER, one);
        vm.expectRevert();
        cards.pay(one, END, mine, proof);
        require(usdc.balanceOf(holder) == 7 * DOLLAR && cards.read(card).spent == 0);
        spendShared(card, 5, 2, false);
        require(usdc.balanceOf(owner) == 0);
    }

    /// Any order of payments, asked or not: the owner pays exactly what the shop gets, and without asking never more than the limit of each day.
    function testFuzzEveryCentIsTheOwnersAndNoDayGoesOverTheLimit(uint32[12] calldata amounts, uint8 asks, uint8 days_) public {
        bytes32 card = share(50 * DOLLAR, 1);
        uint256 free;
        uint256 paid;
        for (uint256 i; i < amounts.length; i++) {
            uint256 amount = uint256(amounts[i]) % (60 * DOLLAR) + 1;
            bool asked = (asks >> (i % 8)) & 1 == 1;
            if ((days_ >> (i % 8)) & 1 == 1) {
                vm.warp(block.timestamp + 1 days);
                free = 0;
            }
            if (!asked && free + amount > 50 * DOLLAR) {
                refuses(MoreCards.OverLimit.selector, card, amount, i + 1, false);
                continue;
            }
            spendShared(card, amount, i + 1, asked);
            paid += amount;
            if (!asked) free += amount;
            require(cards.read(card).spent == free, "wrong sum");
        }
        require(usdc.balanceOf(SHOP) == paid && usdc.balanceOf(owner) == 1_000 * DOLLAR - paid && usdc.balanceOf(holder) == 7 * DOLLAR);
    }
}
