// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IsolatedLendingMarket} from "../../contracts/lending/IsolatedLendingMarket.sol";

interface Vm {
    function warp(uint256) external;
    function startPrank(address) external;
    function stopPrank() external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract MockToken18 {
    uint8 public constant decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract FixedOracle {
    function getMark(address) external view returns (uint256 priceWad, uint64 updatedAt) {
        return (1e18, uint64(block.timestamp));
    }
}

contract LendingBorrowAfterZeroDebtTest {
    function test_borrow_after_full_repay_owes_borrowed_principal() public {
        vm.warp(1_000_000);
        MockToken18 col = new MockToken18();
        MockToken18 bor = new MockToken18();
        FixedOracle oracle = new FixedOracle();
        IsolatedLendingMarket market = new IsolatedLendingMarket(
            IsolatedLendingMarket.MarketConfig({
                collateralToken: address(col),
                borrowToken: address(bor),
                oracle: address(oracle),
                collateralAssetForOracle: address(col),
                borrowAssetForOracle: address(bor),
                maxLtvBps: 7500,
                liquidationThresholdBps: 8500,
                liquidationBonusBps: 500,
                closeFactorBps: 5000,
                reserveFactorBps: 1000,
                baseRateBps: 5000,
                slope1Bps: 5000,
                slope2Bps: 0,
                kinkBps: 10_000
            })
        );

        address lender = address(0x1);
        address alice = address(0x2);
        address bob = address(0x3);

        bor.mint(lender, 100e18);
        vm.startPrank(lender);
        bor.approve(address(market), type(uint256).max);
        market.supplyLiquidity(100e18);
        vm.stopPrank();

        col.mint(alice, 1_000e18);
        vm.startPrank(alice);
        col.approve(address(market), type(uint256).max);
        market.depositCollateral(1_000e18);
        market.borrow(100e18);
        vm.warp(block.timestamp + 365 days);
        bor.mint(alice, 100e18);
        bor.approve(address(market), type(uint256).max);
        market.repay(type(uint256).max);
        vm.stopPrank();

        require(market.totalDebtShares() == 0, "all debt repaid");
        require(market.borrowIndex() == 2e18, "borrowIndex accrued to 2e18");

        col.mint(bob, 1_000e18);
        vm.startPrank(bob);
        col.approve(address(market), type(uint256).max);
        market.depositCollateral(1_000e18);
        market.borrow(100e18);
        vm.stopPrank();

        require(market.debtOf(bob) <= 100e18 + 1, "fresh borrow owed 2x principal");
    }
}
