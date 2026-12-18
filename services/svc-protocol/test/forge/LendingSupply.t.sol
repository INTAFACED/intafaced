// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IsolatedLendingMarket} from "../../contracts/lending/IsolatedLendingMarket.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract SettableOracle {
    mapping(address => uint256) public price;

    function set(address asset, uint256 priceWad) external {
        price[asset] = priceWad;
    }

    function getMark(address asset) external view returns (uint256, uint64) {
        return (price[asset], uint64(block.timestamp));
    }
}

contract LendingSupplyTest {
    address internal constant LENDER = address(0x1E4D);
    address internal constant OTHER = address(0x07E4);
    address internal constant BORROWER = address(0xB0);
    address internal constant KEEPER = address(0x6EE9);
    MockERC20Dec internal col;
    MockERC20Dec internal bor;
    SettableOracle internal oracle;
    IsolatedLendingMarket internal market;

    function _open(uint8 colDecimals, uint8 borDecimals) internal {
        vm.warp(1_000_000);
        col = new MockERC20Dec(colDecimals);
        bor = new MockERC20Dec(borDecimals);
        oracle = new SettableOracle();
        oracle.set(address(col), 1e18);
        oracle.set(address(bor), 1e18);
        market = new IsolatedLendingMarket(
            IsolatedLendingMarket.MarketConfig({
                collateralToken: address(col),
                borrowToken: address(bor),
                oracle: address(oracle),
                collateralAssetForOracle: address(col),
                borrowAssetForOracle: address(bor),
                maxLtvBps: 7500,
                liquidationThresholdBps: 8000,
                liquidationBonusBps: 500,
                closeFactorBps: 10_000,
                reserveFactorBps: 1000,
                baseRateBps: 1000,
                slope1Bps: 0,
                slope2Bps: 0,
                kinkBps: 10_000
            })
        );
    }

    function _supply(address who, uint256 amount) internal {
        bor.mint(who, amount);
        vm.prank(who);
        bor.approve(address(market), amount);
        vm.prank(who);
        market.supplyLiquidity(amount);
    }

    function _collateral(address who, uint256 amount) internal {
        col.mint(who, amount);
        vm.prank(who);
        col.approve(address(market), amount);
        vm.prank(who);
        market.depositCollateral(amount);
    }

    function _borrow(uint256 amount) internal {
        vm.prank(BORROWER);
        market.borrow(amount);
    }

    function _borrowRefused(uint256 amount) internal {
        vm.prank(BORROWER);
        try market.borrow(amount) {
            revert("borrow must refuse");
        } catch {}
    }

    function _repayAll(address who) internal {
        uint256 owed = market.debtOf(who) * 2 + 1;
        bor.mint(who, owed);
        vm.prank(who);
        bor.approve(address(market), owed);
        vm.prank(who);
        market.repay(type(uint256).max);
    }

    function _redeemAll(address who) internal returns (uint256) {
        uint256 shares = market.supplySharesOf(who);
        vm.prank(who);
        return market.redeemLiquidity(shares);
    }

    // Catches: shares that pay out anything but the supply and its part of the interest.
    function test_a_lender_takes_out_the_supply_and_its_interest() public {
        _open(18, 18);
        _supply(LENDER, 75e18);
        _supply(OTHER, 25e18);
        _collateral(BORROWER, 200e18);
        _borrow(100e18);

        vm.prank(LENDER);
        try market.withdrawLiquidity(1e18) {
            revert("no cash while it is all borrowed");
        } catch {}

        vm.warp(block.timestamp + 365 days); // 10 of interest, 1 of it the reserve's
        _repayAll(BORROWER);

        vm.prank(OTHER);
        try market.withdrawLiquidity(30e18) {
            revert("more than its part");
        } catch {}
        uint256 a = _redeemAll(LENDER);
        uint256 b = _redeemAll(OTHER);
        require(a <= 81.75e18 && a >= 81.75e18 - 2, "lender: 75 plus 6.75");
        require(b <= 27.25e18 && b >= 27.25e18 - 2, "other: 25 plus 2.25");
        require(bor.balanceOf(address(market)) >= market.reserveBalance(), "the reserve is still there");
    }

    // Catches: a loan limit or a seizure that changes with a token's decimals.
    function test_the_loan_limit_counts_whole_tokens_whatever_the_decimals() public {
        uint8[2] memory c = [18, 6];
        uint8[2] memory b = [6, 18];
        for (uint256 i = 0; i < 2; i++) {
            _open(c[i], b[i]);
            uint256 one = 10 ** b[i];
            _supply(LENDER, 1_000 * one);
            _collateral(BORROWER, 100 * 10 ** c[i]);
            _borrowRefused(75 * one + 1);
            _borrow(75 * one);

            // 90 percent of the price: 75 owed on 90, over the 80 percent bound.
            oracle.set(address(col), 0.9e18);
            bor.mint(KEEPER, 10 * one);
            vm.prank(KEEPER);
            bor.approve(address(market), 10 * one);
            vm.prank(KEEPER);
            market.liquidate(BORROWER, 9 * one);
            require(col.balanceOf(KEEPER) == (105 * 10 ** c[i]) / 10, "9 repaid buys 9 x 1.05 / 0.9 of collateral");
        }
    }

    // Catches: a loss split unevenly between lenders.
    function test_a_loss_is_shared_by_every_lender() public {
        _open(18, 18);
        _supply(LENDER, 50e18);
        _supply(OTHER, 50e18);
        _collateral(BORROWER, 100e18);
        _borrow(60e18);
        oracle.set(address(col), 0.21e18);
        bor.mint(KEEPER, 20e18);
        vm.prank(KEEPER);
        bor.approve(address(market), 20e18);
        vm.prank(KEEPER);
        market.liquidate(BORROWER, 20e18);

        require(market.debtOf(BORROWER) == 0 && market.totalDebt() == 0, "written off");
        uint256 a = _redeemAll(LENDER);
        uint256 b = _redeemAll(OTHER);
        require(a <= 30e18 && a >= 30e18 - 1 && b <= 30e18 && b >= 30e18 - 1, "40 lost, 20 each");
    }

    // Catches: rounding that credits lenders with more than the cash and debt behind them.
    function testFuzz_lenders_never_own_more_than_cash_and_debt(uint96 supplied, uint96 borrowed, uint32 time, uint96 part) public {
        _open(18, 6);
        uint256 s = uint256(supplied) % 1e15 + 1e6;
        uint256 d = uint256(borrowed) % s + 1;
        _supply(LENDER, s);
        _supply(OTHER, s / 3 + 1);
        _collateral(BORROWER, 1e30);
        _borrow(d);
        vm.warp(block.timestamp + time);
        market.accrue();
        _backed();

        uint256 owed = market.debtOf(BORROWER);
        uint256 pay = uint256(part) % owed + 1;
        bor.mint(BORROWER, pay);
        vm.prank(BORROWER);
        bor.approve(address(market), pay);
        vm.prank(BORROWER);
        market.repay(pay);
        _backed();
        if (market.debtOf(BORROWER) > 0) _repayAll(BORROWER);
        _backed();
        require(market.totalDebtShares() == 0, "cleared");
        _redeemAll(LENDER);
        _redeemAll(OTHER);
        require(market.totalCash() >= market.reserveBalance(), "every lender paid, the reserve whole");
        require(bor.balanceOf(address(market)) == market.totalCash(), "cash is what the market holds");
    }

    function _backed() internal view {
        require(
            market.totalSupplyAssets() + market.reserveBalance() <= market.totalCash() + market.totalDebt(),
            "owned without backing"
        );
    }
}
