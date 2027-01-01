// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {WalletCard} from "../contracts/WalletCard.sol";
import {WithUsdc} from "./Usdc.sol";

contract WalletCardTest is WithUsdc {
    uint256 private constant OWNER = 0xa11ce;
    uint256 private constant CARD = 0xca4d;
    address private constant SHOP = address(0xf1);
    uint128 private constant DOLLAR = 1_000_000;
    uint64 private constant END = 2_000_000_000;
    WalletCard private guard;
    WalletCard.Terms private terms;
    bytes32 private id;

    function setUp() public {
        vm.warp(1_800_000_000);
        guard = new WalletCard(address(this), 50 * DOLLAR, 5);
        terms = WalletCard.Terms(vm.addr(OWNER), bytes32(uint256(1)), vm.addr(CARD), 60 * DOLLAR, 80 * DOLLAR, false, 0, END);
        id = guard.configure(terms, signed(OWNER, guard.termsDigest(terms)));
        require(guard.read(id).version == 1);
    }

    function change(bool frozen) private {
        terms.frozen = frozen;
        terms.version = guard.read(id).version;
        guard.configure(terms, signed(OWNER, guard.termsDigest(terms)));
    }

    function proof(uint256 sale, uint256 amount, bool confirm) private view returns (bytes memory) {
        uint64 version = guard.read(id).version;
        bytes32 digest = guard.paymentDigest(id, version, bytes32(sale), SHOP, amount, END);
        bytes memory approval;
        if (confirm) approval = signed(OWNER, guard.confirmationDigest(digest));
        return abi.encode(WalletCard.Proof(id, version, END, signed(CARD, digest), approval));
    }

    function pay(uint256 sale, uint256 amount, bool confirm) private {
        bytes memory p = proof(sale, amount, confirm);
        require(guard.spend(bytes32(sale), SHOP, amount, p) == terms.owner);
    }

    function rejects(bytes4 reason) private {
        vm.expectRevert(abi.encodeWithSelector(reason));
    }

    function testOnlyOwnerChangesLimitsAndOldInstructionsStayVoidAfterReopening() public {
        bytes memory beforeFreeze = proof(1, DOLLAR, false);
        terms.version = 1;
        bytes memory wrong = signed(CARD, guard.termsDigest(terms));
        rejects(WalletCard.WrongSignature.selector);
        guard.configure(terms, wrong);
        change(true);
        bytes memory frozen = proof(1, DOLLAR, false);
        rejects(WalletCard.Frozen.selector);
        guard.spend(bytes32(uint256(1)), SHOP, DOLLAR, frozen);
        change(false);
        rejects(WalletCard.WrongVersion.selector);
        guard.spend(bytes32(uint256(1)), SHOP, DOLLAR, beforeFreeze);
        bytes memory stale = signed(OWNER, guard.termsDigest(terms));
        rejects(WalletCard.WrongVersion.selector);
        guard.configure(terms, stale);
        pay(1, DOLLAR, false);
    }

    function testConfirmationCannotInvalidateAnOwnerSignedFreeze() public {
        terms.frozen = true;
        terms.version = guard.read(id).version;
        bytes memory freeze = signed(OWNER, guard.termsDigest(terms));
        pay(1, 51 * DOLLAR, true);
        guard.configure(terms, freeze);
        require(guard.read(id).frozen && guard.read(id).spent == 51 * DOLLAR);
    }

    function testSixthSmallPaymentNeedsOwnerEvenAfterChangeAndMidnight() public {
        for (uint256 i = 1; i <= 5; ++i) pay(i, DOLLAR, false);
        change(true);
        change(false);
        vm.warp(block.timestamp + 1 days);
        require(guard.read(id).spent == 0);
        bytes memory p = proof(6, DOLLAR, false);
        rejects(WalletCard.ConfirmationNeeded.selector);
        guard.spend(bytes32(uint256(6)), SHOP, DOLLAR, p);
        pay(6, DOLLAR, true);
        require(guard.read(id).withoutPin == 0 && guard.read(id).sinceConfirmation == 0);
        pay(7, DOLLAR, false);
        require(guard.read(id).spent == 2 * DOLLAR);
    }

    function testCumulativeAmountAndLimitsAreExact() public {
        pay(1, 30 * DOLLAR, false);
        pay(2, 20 * DOLLAR, false);
        bytes memory p = proof(3, 1, false);
        rejects(WalletCard.ConfirmationNeeded.selector);
        guard.spend(bytes32(uint256(3)), SHOP, 1, p);
        pay(3, 30 * DOLLAR, true);
        change(false);
        p = proof(4, 1, true);
        rejects(WalletCard.OverLimit.selector);
        guard.spend(bytes32(uint256(4)), SHOP, 1, p);
        vm.warp(block.timestamp + 1 days);
        p = proof(4, 60 * DOLLAR + 1, true);
        rejects(WalletCard.OverLimit.selector);
        guard.spend(bytes32(uint256(4)), SHOP, 60 * DOLLAR + 1, p);
        p = proof(4, 50 * DOLLAR + 1, false);
        rejects(WalletCard.ConfirmationNeeded.selector);
        guard.spend(bytes32(uint256(4)), SHOP, 50 * DOLLAR + 1, p);
        pay(4, 60 * DOLLAR, true);
    }

    function testInstructionBindsPaymentShopAmountAndTime() public {
        bytes32 sale = bytes32(uint256(1));
        bytes memory p = proof(1, DOLLAR, false);
        rejects(WalletCard.WrongSignature.selector);
        guard.spend(sale, address(2), DOLLAR, p);
        rejects(WalletCard.WrongSignature.selector);
        guard.spend(sale, SHOP, DOLLAR + 1, p);
        rejects(WalletCard.WrongSignature.selector);
        guard.spend(bytes32(uint256(2)), SHOP, DOLLAR, p);
        rejects(WalletCard.PaymentContractOnly.selector);
        vm.prank(SHOP);
        guard.spend(sale, SHOP, DOLLAR, p);
        vm.warp(END);
        rejects(WalletCard.Expired.selector);
        guard.spend(sale, SHOP, DOLLAR, p);
        require(!guard.used(sale) && guard.read(id).spent == 0);
    }

    function failAfterAcceptance(bytes32 sale, bytes calldata p) external {
        guard.spend(sale, SHOP, DOLLAR, p);
        revert("transfer failed");
    }

    function testTransferFailureRollsBackAndRetrySpendsOnce() public {
        bytes32 sale = bytes32(uint256(1));
        bytes memory p = proof(1, DOLLAR, false);
        vm.expectRevert(bytes("transfer failed"));
        this.failAfterAcceptance(sale, p);
        require(!guard.used(sale) && guard.read(id).withoutPin == 0);
        guard.spend(sale, SHOP, DOLLAR, p);
        rejects(WalletCard.AlreadyUsed.selector);
        guard.spend(sale, SHOP, DOLLAR, p);
        require(guard.read(id).withoutPin == 1 && guard.read(id).spent == DOLLAR);
    }
}
