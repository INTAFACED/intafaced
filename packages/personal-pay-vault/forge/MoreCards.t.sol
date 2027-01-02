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
    uint256 private constant SHOPKEY = 0xf00d;
    uint128 private constant DOLLAR = 1_000_000;
    uint64 private constant END = 2_000_000_000;
    PayOnce private payOnce;
    MoreCards private cards;
    address private owner;
    address private holder;

    function setUp() public {
        setUpUsdc();
        payOnce = newPay();
        cards = new MoreCards(IPayments(address(payOnce)), 50 * DOLLAR, 5);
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

    /// `asked`: with the owner's yes. Otherwise with the second word of whoever signs, so that only the limit decides.
    function proofOf(bytes32 card, uint256 key, IPayments.Terms memory t, bool asked) private view returns (bytes memory) {
        return asked ? proofWith(card, key, t, 0, OWNER) : proofWith(card, key, t, key, 0);
    }

    /// Zero: nobody confirms, or nobody says yes.
    function proofWith(bytes32 card, uint256 key, IPayments.Terms memory t, uint256 confirms, uint256 approves) private view returns (bytes memory) {
        bytes32 id = idOf(t);
        bytes32 digest = cards.paymentDigest(card, id, t.partner, t.amount, END);
        bytes memory second;
        bytes memory yes;
        if (confirms != 0) second = signed(confirms, cards.confirmationDigest(digest));
        if (approves != 0) yes = signed(approves, cards.approvalDigest(card, id, t.partner, t.amount, END));
        return abi.encode(MoreCards.Proof(card, END, signed(key, digest), second, yes));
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
        IPayments.Terms memory t = lent(amount, number);
        bytes memory proof = proofOf(card, HOLDER, t, asked);
        cards.pay(t, proof);
    }

    function lent(uint256 amount, uint256 number) private view returns (IPayments.Terms memory) {
        return sale(address(cards), amount, number);
    }

    function fails(bytes4 reason) private {
        vm.expectRevert(abi.encodeWithSelector(reason));
    }

    function refuses(bytes4 reason, bytes32 card, uint256 amount, uint256 number, bool asked) private {
        IPayments.Terms memory t = lent(amount, number);
        refusesWith(reason, t, proofOf(card, HOLDER, t, asked));
    }

    function refusesWith(bytes4 reason, IPayments.Terms memory t, bytes memory proof) private {
        uint256 before = usdc.balanceOf(owner);
        fails(reason);
        cards.pay(t, proof);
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
        fails(MoreCards.InvalidTerms.selector);
        cards.pay(one, proof);
        one.payer = address(cards);
        proof = proofOf(card, OWNER, one, false);
        fails(MoreCards.InvalidTerms.selector);
        cards.pay(one, proof);
    }

    function testASharedCardPaysOutOfTheOwnersWalletAlone() public {
        bytes32 card = share(50 * DOLLAR, 1);
        spendShared(card, 30 * DOLLAR, 1, false);
        spendShared(card, 20 * DOLLAR, 2, false);
        require(usdc.balanceOf(owner) == 950 * DOLLAR && usdc.balanceOf(holder) == 7 * DOLLAR && usdc.balanceOf(SHOP) == 50 * DOLLAR);
        require(usdc.balanceOf(address(cards)) == 0 && usdc.balanceOf(address(payOnce)) == 0 && cards.read(card).spent == 50 * DOLLAR);
        refuses(MoreCards.OverLimit.selector, card, 1, 3, false);
        require(cards.read(card).frees == block.timestamp + 1 days);
        vm.warp(block.timestamp + 1 days - 1);
        refuses(MoreCards.OverLimit.selector, card, 1, 3, false);
        vm.warp(block.timestamp + 1);
        require(cards.read(card).spent == 0 && cards.read(card).frees == 0);
        spendShared(card, 50 * DOLLAR, 3, false);
    }

    function testAboveTheLimitTheOwnersYesIsForThatOnePaymentAlone() public {
        bytes32 card = share(50 * DOLLAR, 1);
        refuses(MoreCards.OverLimit.selector, card, 80 * DOLLAR, 1, false);
        IPayments.Terms memory t = lent(80 * DOLLAR, 1);
        // The holder's own yes, and a yes to another amount.
        refusesWith(MoreCards.WrongSignature.selector, t, proofWith(card, HOLDER, t, HOLDER, HOLDER));
        bytes32 id = idOf(t);
        bytes memory other = signed(OWNER, cards.approvalDigest(card, id, SHOP, 79 * DOLLAR, END));
        bytes memory mine = signed(HOLDER, cards.paymentDigest(card, id, SHOP, t.amount, END));
        refusesWith(MoreCards.WrongSignature.selector, t, abi.encode(MoreCards.Proof(card, END, mine, "", other)));
        spendShared(card, 80 * DOLLAR, 1, true);
        // The same yes again, and none of it counted as spent without asking.
        bytes memory proof = proofOf(card, HOLDER, t, true);
        vm.expectRevert(bytes("pay: exists"));
        cards.pay(t, proof);
        require(cards.read(card).spent == 0 && usdc.balanceOf(owner) == 920 * DOLLAR);
        spendShared(card, 50 * DOLLAR, 2, false);
    }

    function testALateYesPaysNothing() public {
        bytes32 card = share(50 * DOLLAR, 1);
        vm.warp(END);
        IPayments.Terms memory t = lent(80 * DOLLAR, 1);
        bytes memory proof = proofOf(card, HOLDER, t, true);
        // The dollars say it first, because they are asked before the card.
        vm.expectRevert(bytes("FiatTokenV2: authorization is expired"));
        cards.pay(t, proof);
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
        IPayments.Terms memory t = lent(DOLLAR, 1);
        bytes memory proof = proofOf(card, HOLDER, t, false);
        bytes32 id = idOf(t);
        // Past `pay` nobody signs for dollars of the contract, and the holder's own are never this card's.
        vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
        IPayments(address(payOnce)).open(t, END, "", proof);
        IPayments.Terms memory own = sale(holder, DOLLAR, 1);
        bytes memory ownProof = proofOf(card, HOLDER, own, false);
        bytes memory signature = dollars(HOLDER, own);
        fails(MoreCards.NotAllowed.selector);
        IPayments(address(payOnce)).open(own, END, signature, ownProof);
        reverts(own, ownProof, MoreCards.InvalidTerms.selector);
        fails(MoreCards.PaymentContractOnly.selector);
        cards.spend(id, SHOP, DOLLAR, proof);
        require(cards.isValidSignature(id, "") != cards.isValidSignature.selector, "signs for anybody");
        vm.prank(address(usdc));
        require(cards.isValidSignature(id, "") != cards.isValidSignature.selector, "signs past pay");
        // Another shop, another amount, without our word, and one that could wait.
        IPayments.Terms memory x = lent(DOLLAR, 1);
        x.partner = address(0xf2);
        reverts(x, proof, MoreCards.WrongSignature.selector);
        reverts(lent(2 * DOLLAR, 1), proof, MoreCards.WrongSignature.selector);
        x = lent(DOLLAR, 1);
        x.guard = address(0);
        reverts(x, proof, MoreCards.InvalidTerms.selector);
        x = lent(DOLLAR, 1);
        x.until = block.timestamp + 1 hours;
        reverts(x, proof, MoreCards.InvalidTerms.selector);
        // Somebody else as the payer, and with somebody else's signature for the card.
        reverts(sale(vm.addr(STRANGER), DOLLAR, 1), proof, MoreCards.InvalidTerms.selector);
        x = lent(DOLLAR, 1);
        reverts(x, proofOf(card, STRANGER, x, false), MoreCards.WrongSignature.selector);
        // The owner or the holder as the shop: nothing but dollars for themselves.
        x.partner = owner;
        reverts(x, proofOf(card, HOLDER, x, false), MoreCards.InvalidTerms.selector);
        x.partner = holder;
        reverts(x, proofOf(card, HOLDER, x, false), MoreCards.InvalidTerms.selector);
        // A card that doesn't exist.
        reverts(t, proofOf(bytes32(uint256(9)), HOLDER, t, false), MoreCards.InvalidTerms.selector);
        cards.pay(t, proof);
        require(usdc.balanceOf(owner) == 999 * DOLLAR);
    }

    function reverts(IPayments.Terms memory t, bytes memory proof, bytes4 reason) private {
        uint256 before = usdc.balanceOf(owner);
        fails(reason);
        cards.pay(t, proof);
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
        IPayments.Terms memory one = lent(6, 1);
        bytes memory proof = proofOf(card, HOLDER, one, false);
        vm.expectRevert();
        cards.pay(one, proof);
        require(usdc.balanceOf(holder) == 7 * DOLLAR && cards.read(card).spent == 0);
        spendShared(card, 5, 2, false);
        require(usdc.balanceOf(owner) == 0);
    }

    /// The same figures as of the everyday card. The owner isn't there, so it is the holder who confirms.
    function testWithoutTheHoldersSecondWordItPaysOnlyAFewSmallOnes() public {
        bytes32 card = share(500 * DOLLAR, 1);
        IPayments.Terms memory t = lent(50 * DOLLAR + 1, 1);
        refusesWith(MoreCards.ConfirmationNeeded.selector, t, proofWith(card, HOLDER, t, 0, 0));
        for (uint256 i = 1; i <= 5; i++) quick(card, DOLLAR, i);
        t = lent(1, 6);
        refusesWith(MoreCards.ConfirmationNeeded.selector, t, proofWith(card, HOLDER, t, 0, 0));
        // Neither a new day nor another limit is a word of the holder, and nobody else's counts, the owner's neither.
        vm.warp(block.timestamp + 3 days);
        MoreCards.Terms memory more = termsOf(holder, 400 * DOLLAR, 1, 1);
        cards.set(more, signed(OWNER, cards.termsDigest(more)));
        refusesWith(MoreCards.ConfirmationNeeded.selector, t, proofWith(card, HOLDER, t, 0, 0));
        refusesWith(MoreCards.WrongSignature.selector, t, proofWith(card, HOLDER, t, STRANGER, 0));
        refusesWith(MoreCards.WrongSignature.selector, t, proofWith(card, HOLDER, t, OWNER, 0));
        // The owner's yes is for that one payment, and says nothing of who has the phone.
        spendShared(card, 80 * DOLLAR, 7, true);
        refusesWith(MoreCards.ConfirmationNeeded.selector, t, proofWith(card, HOLDER, t, 0, 0));
        require(cards.read(card).withoutPin == 5 && cards.read(card).sinceConfirmation == 5 * DOLLAR);
        cards.pay(t, proofWith(card, HOLDER, t, HOLDER, 0));
        require(cards.read(card).withoutPin == 0 && cards.read(card).sinceConfirmation == 0);
        quick(card, 30 * DOLLAR, 8);
        quick(card, 20 * DOLLAR, 9);
        t = lent(1, 10);
        refusesWith(MoreCards.ConfirmationNeeded.selector, t, proofWith(card, HOLDER, t, 0, 0));
    }

    function quick(bytes32 card, uint256 amount, uint256 number) private {
        IPayments.Terms memory t = lent(amount, number);
        cards.pay(t, proofWith(card, HOLDER, t, 0, 0));
    }

    /// The shop signs, and anybody hands it to the payment contract, past all of us.
    function refundPast(bytes32 id, uint256 back) private {
        bytes32 number = payOnce.refundIdOf(id, back);
        bytes memory signature = depositTo(address(payOnce), SHOPKEY, back - payOnce.oursIn(id, back), END, number);
        vm.prank(address(0x5757));
        payOnce.refund(id, back, END, signature);
    }

    function testARefundGoesToTheOwnerAlsoOfAPartAndAfterTheCardHasEnded() public {
        bytes32 card = share(50 * DOLLAR, 1);
        bytes32 other = shareOf(STRANGER, 50 * DOLLAR);
        IPayments.Terms memory t = lent(40 * DOLLAR, 1);
        // A part of it is ours, and comes back with the shop's.
        (t.partner, t.ours) = (vm.addr(SHOPKEY), 3);
        IPayments.Terms memory u = lent(10 * DOLLAR, 2);
        u.partner = t.partner;
        cards.pay(t, proofOf(card, HOLDER, t, false));
        cards.pay(u, proofOf(other, HOLDER, u, false));
        (bytes32 id, bytes32 second) = (idOf(t), idOf(u));
        fails(MoreCards.NothingBack.selector);
        cards.sendBack(id);
        refundPast(id, 15 * DOLLAR);
        refundPast(second, 10 * DOLLAR);
        (address to, uint256 amount) = cards.comesBack(id);
        require(to == owner && amount == 15 * DOLLAR);
        cards.sendBack(id);
        require(usdc.balanceOf(owner) == 975 * DOLLAR && usdc.balanceOf(holder) == 7 * DOLLAR);
        fails(MoreCards.NothingBack.selector);
        cards.sendBack(id);
        endIt(1);
        refundPast(id, 5 * DOLLAR);
        refundPast(id, 20 * DOLLAR);
        vm.prank(vm.addr(0x77));
        cards.sendBack(id);
        require(usdc.balanceOf(owner) == 1_000 * DOLLAR && usdc.balanceOf(holder) == 7 * DOLLAR);
        // Of our part nothing is left that we could ever collect.
        require(payOnce.ours() == 0);
        // The other owner's dollars were never touched.
        require(usdc.balanceOf(address(cards)) == 10 * DOLLAR);
        cards.sendBack(second);
        require(usdc.balanceOf(vm.addr(STRANGER)) == 1_000 * DOLLAR && usdc.balanceOf(address(cards)) == 0);
        fails(MoreCards.NothingBack.selector);
        cards.sendBack(bytes32(uint256(5)));
    }

    function shareOf(uint256 key, uint128 limit) private returns (bytes32) {
        address who = vm.addr(key);
        usdc.mint(who, 1_000 * DOLLAR);
        MoreCards.Terms memory t = MoreCards.Terms(who, bytes32(uint256(1)), holder, limit, 0, END);
        return cards.share(t, signed(key, cards.termsDigest(t)), 10_000 * DOLLAR, END, leave(key, 10_000 * DOLLAR));
    }

    function testItCantBeMadeWhereDollarsAreWorthSomething() public {
        for (uint256 i; i < 2; i++) {
            uint256 chain = [uint256(8453), 1][i];
            vm.chainId(chain);
            vm.expectRevert(abi.encodeWithSelector(MoreCards.OnlyTestNetworks.selector, chain));
            new MoreCards(IPayments(address(payOnce)), 50 * DOLLAR, 5);
        }
    }

    struct Went {
        uint256 at;
        uint256 amount;
        uint256 card;
    }

    /// Two cards at any times, mostly around midnight and a day later, some in one block, and a limit that is lowered and raised in between. Each payment that
    /// fits goes and no other, by a count of our own over every payment, and every cent is the owner's.
    function testFuzzNoCardPaysMoreThanItsLimitInAny24Hours(uint256 seed) public {
        bytes32[2] memory card = [share(50 * DOLLAR, 1), share(50 * DOLLAR, 2)];
        uint256[2] memory limit = [uint256(50 * DOLLAR), 50 * DOLLAR];
        Went[] memory all = new Went[](24);
        uint256 paid;
        vm.warp((block.timestamp / 1 days + 1) * 1 days - 2);
        for (uint256 i; i < all.length; i++) {
            seed = uint256(keccak256(abi.encode(seed)));
            vm.warp(block.timestamp + stepOf(seed));
            uint256 which = (seed >> 8) % 2;
            if ((seed >> 16) % 6 == 0) {
                limit[which] = (20 + (seed >> 24) % 40) * DOLLAR;
                MoreCards.Terms memory t = termsOf(holder, uint128(limit[which]), cards.read(card[which]).version, which + 1);
                cards.set(t, signed(OWNER, cards.termsDigest(t)));
            }
            uint256 amount = (seed >> 64) % (30 * DOLLAR) + 1;
            uint256 day;
            for (uint256 j; j < i; j++) if (all[j].card == which && all[j].at + 1 days > block.timestamp) day += all[j].amount;
            require(cards.read(card[which]).spent == day, "wrong sum");
            if (day + amount > limit[which]) {
                refuses(MoreCards.OverLimit.selector, card[which], amount, i + 1, false);
                continue;
            }
            spendShared(card[which], amount, i + 1, false);
            all[i] = Went(block.timestamp, amount, which);
            paid += amount;
        }
        require(usdc.balanceOf(SHOP) == paid && usdc.balanceOf(owner) == 1_000 * DOLLAR - paid && usdc.balanceOf(holder) == 7 * DOLLAR);
    }

    /// The same block, a second, some hours, or right at the edge of a day after the last one.
    function stepOf(uint256 seed) private pure returns (uint256) {
        return [0, 1, seed % 1 hours, seed % 12 hours, 1 days - 1, 1 days][(seed >> 128) % 6];
    }
}
