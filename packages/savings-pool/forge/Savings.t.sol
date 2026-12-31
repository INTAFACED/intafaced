// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PracticePool} from "../contracts/PracticePool.sol";
import {Savings} from "../contracts/Savings.sol";
import {Vm, World} from "./Tools.sol";

/// A pool that takes the money and says something else than it does.
contract LyingPool {
    address public immutable asset;
    uint256 public pays;
    mapping(address => uint256) public balanceOf;

    constructor(address asset_, uint256 pays_) {
        asset = asset_;
        pays = pays_;
    }

    function deposit(uint256 assets, address receiver) external returns (uint256) {
        (bool ok,) = asset.call(abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), assets));
        require(ok);
        balanceOf[receiver] += assets * pays / 100;
        return assets;
    }

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256) {
        (bool ok,) = asset.call(abi.encodeWithSignature("transfer(address,uint256)", receiver, assets));
        require(ok);
        balanceOf[owner] = 0;
        return assets;
    }

    function convertToAssets(uint256 shares) external pure returns (uint256) {
        return shares;
    }

    function convertToShares(uint256 assets) external pure returns (uint256) {
        return assets;
    }
}

contract SavingsTest is World {
    Savings.Plan private plan;
    bytes private yes;
    uint256 private soon;

    function setUp() public {
        setUpWorld();
        usdc.mint(person, 2_000 * D);
        plan = planOf(1);
        yes = signedPlan(plan, KEY);
        soon = block.timestamp + 180;
        allowAll();
    }

    function putIn(uint256 run, uint256 amount) private {
        vm.prank(runner);
        savings.putIn(plan, yes, bytes32(run), amount, soon);
    }

    function bring(uint256 run, uint256 amount) private {
        vm.prank(runner);
        savings.bringBack(plan, yes, bytes32(run), amount, soon);
    }

    function test_putsInAndBringsBackToTheCent() public {
        putIn(1, 1_700 * D);
        same(usdc.balanceOf(person), 300 * D);
        nearly(worth(), 1_700 * D);
        bring(1, 80 * D);
        same(usdc.balanceOf(person), 380 * D);
        nearly(worth(), 1_620 * D);
        vm.prank(runner);
        savings.bringAll(plan, yes, bytes32(uint256(2)), 0, soon);
        same(pool.balanceOf(person), 0);
        nearly(usdc.balanceOf(person), 2_000 * D);
        same(usdc.balanceOf(address(savings)), 0);
    }

    /// The service that keeps what a wallet has promised finds the transfer right behind the number, as at the token.
    function test_theTransferIsTheNextEventAfterTheNumber() public {
        vm.recordLogs();
        putIn(77, 500 * D);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        require(logs[0].topics[0] == keccak256("AuthorizationUsed(address,bytes32)"), "number");
        require(logs[0].emitter == address(savings) && logs[0].topics[2] == bytes32(uint256(77)), "whose");
        require(logs[1].topics[0] == keccak256("Transfer(address,address,uint256)") && logs[1].emitter == address(usdc), "transfer");
        same(uint256(logs[1].topics[1]), uint160(person));
        same(uint256(logs[1].topics[2]), uint160(address(savings)));
        same(abi.decode(logs[1].data, (uint256)), 500 * D);
        require(savings.authorizationState(person, bytes32(uint256(77))), "used");
    }

    function test_eachNumberOnce() public {
        putIn(1, 100 * D);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.RunDone.selector, bytes32(uint256(1))));
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        bring(1, 10 * D);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.RunDone.selector, bytes32(uint256(1))));
        savings.bringBack(plan, yes, bytes32(uint256(1)), 10 * D, soon);
    }

    function test_nobodyButTheRunner() public {
        vm.expectRevert(abi.encodeWithSelector(Savings.NotTheRunner.selector, address(this)));
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        vm.expectRevert(abi.encodeWithSelector(Savings.NotTheRunner.selector, address(this)));
        savings.bringAll(plan, yes, bytes32(uint256(1)), 0, soon);
    }

    function test_onlyWhatWasSigned() public {
        plan.keep = 0;
        vm.prank(runner);
        vm.expectRevert(Savings.NotSigned.selector);
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        plan = planOf(1);
        plan.runner = address(this);
        vm.expectRevert(Savings.NotSigned.selector);
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        plan = planOf(1);
        plan.most = type(uint256).max;
        vm.prank(runner);
        vm.expectRevert(Savings.NotSigned.selector);
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        bytes memory notTheirs = signedPlan(planOf(1), 0xbad);
        vm.prank(runner);
        vm.expectRevert(Savings.NotSigned.selector);
        savings.bringBack(planOf(1), notTheirs, bytes32(uint256(1)), 1, soon);
    }

    function test_whatIsKeptStaysInTheWallet() public {
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooLittleStays.selector, 300 * D - 1, 300 * D));
        savings.putIn(plan, yes, bytes32(uint256(1)), 1_700 * D + 1, soon);
        putIn(1, 1_700 * D);
    }

    function test_neverMoreInsideThanTheyWanted() public {
        plan.most = 1_000 * D;
        yes = signedPlan(plan, KEY);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooMuchInside.selector, 1_001 * D, 1_000 * D));
        savings.putIn(plan, yes, bytes32(uint256(1)), 1_001 * D, soon);
        putIn(1, 1_000 * D);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooMuchInside.selector, 1_005 * D, 1_000 * D));
        savings.putIn(plan, yes, bytes32(uint256(2)), 5 * D, soon);
    }

    /// At that second already, as the token does with a signed payment: whoever waited for it can give the money free.
    function test_fromThatSecondOnNever() public {
        vm.warp(soon);
        vm.startPrank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooLate.selector, soon));
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooLate.selector, soon));
        savings.bringBack(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon + 1);
        vm.warp(plan.endsAt);
        vm.expectRevert(abi.encodeWithSelector(Savings.TooLate.selector, plan.endsAt));
        savings.putIn(plan, yes, bytes32(uint256(2)), 100 * D, plan.endsAt + 60);
        // Bringing it back has no end.
        savings.bringBack(plan, yes, bytes32(uint256(2)), 50 * D, plan.endsAt + 60);
        vm.stopPrank();
    }

    function test_afterTheirNoNothingGoesInAndAllCanComeBack() public {
        putIn(1, 1_000 * D);
        bytes memory no = signed(
            KEY, savings.domainSeparator(), keccak256(abi.encode(keccak256("StopSavings(address person,uint256 number)"), person, 1))
        );
        vm.expectRevert(Savings.NotSigned.selector);
        savings.stopSigned(person, 2, no);
        savings.stopSigned(person, 1, no);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.PlanOver.selector, 2));
        savings.putIn(plan, yes, bytes32(uint256(2)), 100 * D, soon);
        vm.prank(runner);
        savings.bringAll(plan, yes, bytes32(uint256(2)), 999 * D, soon);
        nearly(usdc.balanceOf(person), 2_000 * D);
        // An old no says nothing against a plan that they signed later.
        plan = planOf(2);
        yes = signedPlan(plan, KEY);
        putIn(3, 100 * D);
        savings.stopSigned(person, 1, no);
        putIn(4, 100 * D);
    }

    function test_aNewPlanEndsTheOldOne() public {
        Savings.Plan memory old = plan;
        bytes memory oldYes = yes;
        plan = planOf(2);
        yes = signedPlan(plan, KEY);
        putIn(1, 100 * D);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.PlanOver.selector, 2));
        savings.putIn(old, oldYes, bytes32(uint256(2)), 100 * D, soon);
    }

    function test_theirSharesAreTheirsWithoutUs() public {
        putIn(1, 1_000 * D);
        uint256 all = pool.balanceOf(person);
        vm.prank(person);
        pool.redeem(all, person, person);
        nearly(usdc.balanceOf(person), 2_000 * D);
    }

    function test_whenThePoolIsDryOnlyWhatIsThereComes() public {
        putIn(1, 1_700 * D);
        uint256 most = pool.cash() - 40 * D;
        vm.prank(borrower);
        pool.borrow(most);
        same(pool.maxWithdraw(person), 40 * D);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(PracticePool.NotEnoughCash.selector, 80 * D, 40 * D));
        savings.bringBack(plan, yes, bytes32(uint256(1)), 80 * D, soon);
        same(usdc.balanceOf(person), 300 * D);
        vm.prank(runner);
        savings.bringAll(plan, yes, bytes32(uint256(2)), 0, soon);
        nearly(usdc.balanceOf(person), 340 * D);
        nearly(worth(), 1_660 * D + 1);
        // The number of what was refused is free, because nothing happened under it.
        vm.prank(borrower);
        pool.repay(1_000 * D);
        bring(1, 80 * D);
    }

    function test_aLossIsCarriedByShare() public {
        putIn(1, 1_700 * D);
        uint256 before = pool.totalAssets();
        uint256 had = worth();
        vm.prank(borrower);
        pool.loseLoan(10_000 * D);
        nearly(worth(), had * (before - 10_000 * D) / before + 1);
        bring(1, 80 * D);
        vm.prank(runner);
        savings.bringAll(plan, yes, bytes32(uint256(2)), 0, soon);
        same(pool.balanceOf(person), 0);
    }

    function test_aPoolThatLiesGetsNothing() public {
        LyingPool liar = new LyingPool(address(usdc), 99);
        plan.pool = address(liar);
        yes = signedPlan(plan, KEY);
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.UnfairPool.selector, 100 * D, 99 * D));
        savings.putIn(plan, yes, bytes32(uint256(1)), 100 * D, soon);
        same(usdc.balanceOf(person), 2_000 * D);
        LyingPool taker = new LyingPool(address(usdc), 100);
        plan.pool = address(taker);
        yes = signedPlan(plan, KEY);
        putIn(1, 100 * D);
        // It takes all shares for a tenth of the money.
        vm.prank(runner);
        vm.expectRevert(abi.encodeWithSelector(Savings.UnfairPool.selector, 100 * D, 10 * D));
        savings.bringBack(plan, yes, bytes32(uint256(1)), 10 * D, soon);
    }

    function test_permitsThatSomebodyElseHandedInFirst() public {
        allowAll();
        putIn(1, 100 * D);
    }

    function takeBackPermits() private {
        vm.prank(person);
        usdc.approve(address(savings), 0);
        vm.prank(person);
        pool.approve(address(savings), 0);
    }

    /// Whoever estimates the gas looks for the least that goes through. That has to be enough for both permits.
    function test_theLeastGasThatGoesThroughGivesBothPermits() public {
        takeBackPermits();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory data = abi.encodeCall(
            Savings.allow,
            (
                person,
                address(pool),
                deadline,
                permitted(usdc.DOMAIN_SEPARATOR(), usdc.nonces(person), deadline),
                permitted(pool.DOMAIN_SEPARATOR(), pool.nonces(person), deadline)
            )
        );
        bool ok;
        for (uint256 gas_ = 20_000; !ok && gas_ < 400_000; gas_ += 1_000) (ok,) = address(savings).call{gas: gas_}(data);
        require(ok, "never");
        same(usdc.allowance(person, address(savings)), type(uint256).max);
        same(pool.allowance(person, address(savings)), type(uint256).max);
    }

    function test_aPermitThatDoesNotHoldIsSaid() public {
        takeBackPermits();
        uint256 deadline = block.timestamp + 1 hours;
        Savings.Permit memory good = permitted(usdc.DOMAIN_SEPARATOR(), usdc.nonces(person), deadline);
        vm.expectRevert(abi.encodeWithSelector(Savings.NotAllowed.selector, address(pool)));
        savings.allow(person, address(pool), deadline, good, good);
    }

    /// No amount, taken in any order, makes money, and none is lost but the last unit of a rounding.
    function testFuzz_inAndOut(uint96 a, uint96 b, uint32 wait) public {
        uint256 amount = 1 + a % (1_700 * D);
        putIn(1, amount);
        vm.warp(block.timestamp + wait % 100);
        vm.prank(borrower);
        uint256 paid = pool.payInterest();
        uint256 most = pool.maxWithdraw(person);
        if (most == 0) return;
        bring(1, 1 + b % most);
        if (pool.maxRedeem(person) > 0 && worth() > 0) {
            vm.prank(runner);
            savings.bringAll(plan, yes, bytes32(uint256(2)), 0, soon);
        }
        uint256 has = usdc.balanceOf(person);
        require(has + 3 >= 2_000 * D && has <= 2_000 * D + paid, "money made or lost");
    }

    function test_onlyOnAPracticeNetwork() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(Savings.NetworkRefused.selector, 8453));
        new Savings(address(usdc));
        vm.expectRevert(abi.encodeWithSelector(PracticePool.NetworkRefused.selector, 8453));
        new PracticePool(address(usdc), borrower);
    }
}
