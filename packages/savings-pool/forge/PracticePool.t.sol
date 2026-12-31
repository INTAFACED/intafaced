// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PracticePool} from "../contracts/PracticePool.sol";
import {World} from "./Tools.sol";

contract PracticePoolTest is World {
    function setUp() public {
        setUpWorld();
        usdc.mint(person, 100_000 * D);
        vm.prank(person);
        usdc.approve(address(pool), type(uint256).max);
    }

    function test_aShareIsWorthMoreOnlyOnceInterestHasArrived() public {
        vm.prank(person);
        pool.deposit(10_000 * D, person);
        uint256 had = worth();
        vm.warp(block.timestamp + 365 days);
        same(worth(), had);
        same(pool.interestOwed(), 3_300 * D);
        // 5% on the 66,000 that are lent, spread over the 110,000 that lie here.
        same(pool.rateNow(), 30_000);
        vm.prank(borrower);
        same(pool.payInterest(), 3_300 * D);
        nearly(worth(), 10_300 * D);
        same(pool.interestOwed(), 0);
    }

    function test_whatIsOwedIsCountedWithTheRateAndTheLoanOfItsTime() public {
        vm.warp(block.timestamp + 73 days);
        vm.startPrank(borrower);
        pool.setBorrowRate(1_000);
        same(pool.interestOwed(), 660 * D);
        vm.warp(block.timestamp + 73 days);
        pool.repay(33_000 * D);
        same(pool.interestOwed(), 1_980 * D);
        vm.warp(block.timestamp + 73 days);
        pool.loseLoan(33_000 * D);
        same(pool.interestOwed(), 2_640 * D);
        vm.stopPrank();
    }

    function test_oftenPaidIsAsMuchAsOncePaid() public {
        uint256 all;
        vm.startPrank(borrower);
        for (uint256 i = 0; i < 100; i++) {
            vm.warp(block.timestamp + 61);
            all += pool.payInterest();
        }
        vm.stopPrank();
        same(all, 66_000 * D * 500 * 6_100 / (10_000 * 365 days));
    }

    function test_dollarsThatAreJustSentHereChangeNoPrice() public {
        vm.prank(person);
        pool.deposit(10_000 * D, person);
        uint256 had = worth();
        vm.prank(borrower);
        usdc.transfer(address(pool), 5_000 * D);
        same(worth(), had);
    }

    /// The first one can't make the first share so dear that the second one gets nothing for their money.
    function test_theFirstTakesNothingFromTheSecond() public {
        PracticePool fresh = new PracticePool(address(usdc), borrower);
        usdc.mint(house, 10_000 * D + 1);
        vm.startPrank(house);
        usdc.approve(address(fresh), type(uint256).max);
        fresh.deposit(1, house);
        usdc.transfer(address(fresh), 10_000 * D);
        vm.stopPrank();
        vm.startPrank(person);
        usdc.approve(address(fresh), type(uint256).max);
        fresh.deposit(1_000 * D, person);
        nearly(fresh.maxWithdraw(person), 1_000 * D);
        vm.stopPrank();
    }

    function test_onlyTheBorrower() public {
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.borrow(1);
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.loseLoan(1);
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.setBorrowRate(1);
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.repay(1);
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.payInterest();
        vm.expectRevert(PracticePool.NotTheBorrower.selector);
        pool.payAhead(1);
    }

    /// A month in a minute is real money from the borrower, and takes nothing from what it owes.
    function test_paidAheadArrivesLikeAnyInterest() public {
        (uint256 had, uint256 books, uint256 owes) = (worth(), pool.totalAssets(), pool.interestOwed());
        usdc.mint(borrower, 1_100 * D);
        uint256 has = usdc.balanceOf(borrower);
        vm.prank(borrower);
        pool.payAhead(1_100 * D);
        same(usdc.balanceOf(borrower), has - 1_100 * D);
        same(pool.totalAssets(), books + 1_100 * D);
        same(pool.interestOwed(), owes);
        nearly(worth() - had, had * 1_100 * D / books);
    }

    function test_nobodyTakesSomebodyElsesShares() public {
        vm.expectRevert(PracticePool.NotAllowed.selector);
        pool.redeem(1e12, address(this), house);
        vm.expectRevert(PracticePool.NotAllowed.selector);
        pool.transferFrom(house, address(this), 1);
        vm.expectRevert(PracticePool.NotEnoughShares.selector);
        pool.transfer(house, 1);
    }
}

/// Three savers and the borrower do what they like. What lies in the pool is always what its books say, and it can always pay what it says it can.
contract PoolLife is World {
    address[3] private savers = [address(0x1001), address(0x1002), address(0x1003)];
    uint256 public put;
    uint256 public taken;

    constructor() {
        setUpWorld();
        for (uint256 i = 0; i < 3; i++) {
            usdc.mint(savers[i], 1_000_000 * D);
            vm.prank(savers[i]);
            usdc.approve(address(pool), type(uint256).max);
        }
        put = 100_000 * D;
    }

    function deposit(uint256 who, uint256 amount) external {
        address s = savers[who % 3];
        amount = 1 + amount % (10_000 * D);
        if (usdc.balanceOf(s) < amount || pool.convertToShares(amount) == 0) return;
        vm.prank(s);
        pool.deposit(amount, s);
        put += amount;
    }

    function withdraw(uint256 who, uint256 amount) external {
        address s = savers[who % 3];
        uint256 most = pool.maxWithdraw(s);
        if (most == 0) return;
        amount = amount % 4 == 0 ? most : 1 + amount % most;
        vm.prank(s);
        pool.withdraw(amount, s, s);
        taken += amount;
    }

    function redeemMost(uint256 who) external {
        address s = savers[who % 3];
        uint256 shares = pool.maxRedeem(s);
        if (shares == 0 || pool.convertToAssets(shares) == 0) return;
        vm.prank(s);
        taken += pool.redeem(shares, s, s);
    }

    function borrow(uint256 amount) external {
        uint256 cash = pool.cash();
        vm.prank(borrower);
        pool.borrow(amount % (cash + 1));
    }

    function repay(uint256 amount) external {
        uint256 lent = pool.lent();
        vm.prank(borrower);
        pool.repay(amount % (lent + 1));
    }

    function lose(uint256 amount) external {
        uint256 lent = pool.lent();
        vm.prank(borrower);
        pool.loseLoan(amount % (lent / 20 + 1));
    }

    function interest(uint256 time) external {
        vm.warp(block.timestamp + time % 30 days);
        vm.prank(borrower);
        pool.payInterest();
    }

    function check() external view {
        require(usdc.balanceOf(address(pool)) == pool.cash(), "what lies there");
        require(put + pool.interestPaid() - pool.loansLost() - taken == pool.totalAssets(), "every unit");
        uint256 all = pool.convertToAssets(pool.balanceOf(house));
        for (uint256 i = 0; i < 3; i++) {
            uint256 mine = pool.convertToAssets(pool.balanceOf(savers[i]));
            uint256 most = pool.maxWithdraw(savers[i]);
            require(most <= mine && most <= pool.cash(), "more than is there");
            all += mine;
        }
        require(all <= pool.totalAssets(), "more shared out than there is");
    }
}

contract PoolInvariants {
    PoolLife private life;

    function setUp() public {
        life = new PoolLife();
    }

    function targetContracts() external view returns (address[] memory all) {
        all = new address[](1);
        all[0] = address(life);
    }

    function invariant_everyUnitIsSomewhere() external view {
        life.check();
    }
}
