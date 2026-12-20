// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IsolatedLendingMarket} from "../../contracts/lending/IsolatedLendingMarket.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";
import {LendingVaultMarketSetup, LendingVaultMarketOracle, vm} from "./LendingVaultMarketInvariant.t.sol";

/**
 *  Single attack sequences on the lending market's share and debt rounding. Tests only.
 */
contract LendingVaultMarketAttackTest is LendingVaultMarketSetup {
    address internal constant ATTACKER = address(0xA77AC);
    address internal constant VICTIM = address(0x51C7);
    address internal constant LENDER = address(0x1E4D);
    address internal constant BORROWER = address(0xB0);

    IsolatedLendingMarket internal market;
    MockERC20Dec internal col;
    MockERC20Dec internal bor;
    LendingVaultMarketOracle internal oracle;

    function setUp() public {
        vm.warp(1_000_000);
        (market, col, bor, oracle) = _openMarket();
        address[4] memory who = [ATTACKER, VICTIM, LENDER, BORROWER];
        for (uint256 i = 0; i < who.length; i++) {
            vm.prank(who[i]);
            bor.approve(address(market), type(uint256).max);
            vm.prank(who[i]);
            col.approve(address(market), type(uint256).max);
        }
    }

    function _supply(address who, uint256 amount) internal {
        bor.mint(who, amount);
        vm.prank(who);
        market.supplyLiquidity(amount);
    }

    function _borrowWith(address who, uint256 amount) internal {
        col.mint(who, amount * 1e13); // 10x the loan at a 1:1 mark: 18-decimal collateral, 6-decimal debt
        vm.prank(who);
        market.depositCollateral(amount * 1e13);
        vm.prank(who);
        market.borrow(amount);
    }

    function _repayAll(address who) internal {
        uint256 debt = market.debtOf(who);
        if (debt == 0) return;
        bor.mint(who, debt);
        vm.prank(who);
        market.repay(type(uint256).max);
    }

    function _redeemAll(address who) internal returns (uint256) {
        uint256 shares = market.supplySharesOf(who);
        if (shares == 0 || market.supplyOf(who) == 0) return 0;
        vm.prank(who);
        return market.redeemLiquidity(shares);
    }

    // Catches: the first-lender attack (a dust supply, a gift sent straight to the market, its own loan's interest)
    // pricing the next lender out of its deposit, or paying the attacker for it; no existing test plays the attacker.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_a_first_lender_cannot_price_out_the_next(
        uint64 dust,
        uint96 gift,
        uint64 loan,
        uint32 time,
        uint96 deposit
    ) public {
        uint256 a = _bound(dust, 1, 1e6);
        uint256 v = _bound(deposit, 1, 1e15);
        uint256 spent = a;
        _supply(ATTACKER, a);
        uint256 g = _bound(gift, 0, 1e12 * BOR_UNIT);
        if (g > 0) {
            bor.mint(ATTACKER, g);
            vm.prank(ATTACKER);
            bor.transfer(address(market), g);
            spent += g;
        }
        uint256 b = _bound(loan, 0, a);
        if (b > 0) _borrowWith(ATTACKER, b);
        vm.warp(block.timestamp + _bound(time, 0, 365 days));
        market.accrue();

        _supply(VICTIM, v);
        require(market.supplyOf(VICTIM) + 1 >= v, "the next lender was priced out of its deposit");

        uint256 owed = market.debtOf(ATTACKER);
        _repayAll(ATTACKER);
        spent += owed;
        uint256 got = b + _redeemAll(ATTACKER);
        require(got <= spent, "the attacker came out ahead");
        require(_redeemAll(VICTIM) + 1 >= v, "the next lender could not take its deposit back");
    }

    // Catches: dust borrows and dust repays rounding debt shares down once interest has moved the index, so a
    // borrower ends up owing less than it took; existing tests borrow and repay in whole amounts.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_dust_borrows_and_repays_never_owe_less_than_taken(
        uint32 time,
        uint8 borrows,
        uint16 chunk,
        uint8 repays,
        uint16 repayChunk
    ) public {
        _supply(LENDER, 1e12);
        _borrowWith(LENDER, 5e11); // moves the index once time passes
        vm.warp(block.timestamp + _bound(time, 1 days, 730 days));
        market.accrue();
        require(market.borrowIndex() > WAD, "interest moved the index");

        col.mint(BORROWER, 1e30);
        vm.prank(BORROWER);
        market.depositCollateral(1e30);
        uint256 taken;
        uint256 n = _bound(borrows, 1, 40);
        uint256 c = _bound(chunk, 1, 5000);
        for (uint256 i = 0; i < n; i++) {
            vm.prank(BORROWER);
            market.borrow(c);
            taken += c;
            require(market.debtOf(BORROWER) >= taken, "a dust borrow owes less than it took");
        }

        uint256 paid;
        uint256 m = _bound(repays, 1, 40);
        uint256 p = _bound(repayChunk, 1, 5000);
        bor.mint(BORROWER, taken * 2 + m * p); // a dust repay that clears no share still costs its amount
        for (uint256 i = 0; i < m && market.debtOf(BORROWER) > 0; i++) {
            uint256 debt0 = market.debtOf(BORROWER);
            uint256 bal0 = bor.balanceOf(BORROWER);
            vm.prank(BORROWER);
            market.repay(p);
            uint256 spent = bal0 - bor.balanceOf(BORROWER);
            require(debt0 - market.debtOf(BORROWER) <= spent, "a dust repay cleared more than it paid");
            paid += spent;
        }
        uint256 left = market.debtOf(BORROWER);
        if (left > 0) {
            vm.prank(BORROWER);
            market.repay(type(uint256).max);
            paid += left;
        }
        require(market.debtSharesOf(BORROWER) == 0, "cleared");
        require(paid >= taken, "the borrower paid back less than it took");
    }
}
