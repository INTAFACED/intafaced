// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IsolatedLendingMarket} from "../../contracts/lending/IsolatedLendingMarket.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

/**
 * Stateful attack tests on the isolated lending market (deposits held as shares, #16106).
 *
 * A handler drives random sequences of what lenders, borrowers, keepers and the market itself
 * can do: supply, exact withdraw, redeem, collateral in and out, borrow, repay, liquidate,
 * price moves, time passing and tokens sent straight to the market. Each call checks the rule
 * that call must keep (share price never falls outside a write-off, no shares or debt for free,
 * a healthy loan is never liquidated, a seizure never beats its bonus); the invariants check the
 * books between calls. Tests only: the market itself is not changed.
 */
interface LendingVaultMarketVm {
    function warp(uint256) external;
    function prank(address) external;
}

LendingVaultMarketVm constant vm = LendingVaultMarketVm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract LendingVaultMarketOracle {
    mapping(address => uint256) public price;

    function set(address asset, uint256 priceWad) external {
        price[asset] = priceWad;
    }

    function getMark(address asset) external view returns (uint256, uint64) {
        return (price[asset], uint64(block.timestamp));
    }
}

/**
 *  One market, opened the same way by the stateful and the stateless tests. TEST rates and marks.
 */
abstract contract LendingVaultMarketSetup {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant COL_UNIT = 1e18;
    uint256 internal constant BOR_UNIT = 1e6;
    uint16 internal constant MAX_LTV = 7500;
    uint16 internal constant LIQ_THRESHOLD = 8000;
    uint16 internal constant LIQ_BONUS = 500;
    uint16 internal constant RESERVE_CUT = 1000;

    function _openMarket()
        internal
        returns (IsolatedLendingMarket market, MockERC20Dec col, MockERC20Dec bor, LendingVaultMarketOracle oracle)
    {
        col = new MockERC20Dec(18);
        bor = new MockERC20Dec(6);
        oracle = new LendingVaultMarketOracle();
        oracle.set(address(col), 1e18);
        oracle.set(address(bor), 1e18);
        market = new IsolatedLendingMarket(
            IsolatedLendingMarket.MarketConfig({
                collateralToken: address(col),
                borrowToken: address(bor),
                oracle: address(oracle),
                collateralAssetForOracle: address(col),
                borrowAssetForOracle: address(bor),
                maxLtvBps: MAX_LTV,
                liquidationThresholdBps: LIQ_THRESHOLD,
                liquidationBonusBps: LIQ_BONUS,
                closeFactorBps: 5000,
                reserveFactorBps: RESERVE_CUT,
                baseRateBps: 200,
                slope1Bps: 1800,
                slope2Bps: 30_000,
                kinkBps: 8000
            })
        );
    }

    function _bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }

    /**
     * The market's own health rule, written out: collateral value x threshold covers the debt value.
     */
    function _healthyAt(IsolatedLendingMarket market, LendingVaultMarketOracle oracle, address who, uint16 bps)
        internal
        view
        returns (bool)
    {
        uint256 debt = market.debtOf(who);
        if (debt == 0) return true;
        uint256 colValue = (market.collateralOf(who) * oracle.price(market.collateralToken())) / COL_UNIT;
        uint256 debtValue = (debt * oracle.price(market.borrowToken()) + BOR_UNIT - 1) / BOR_UNIT;
        return colValue * bps >= debtValue * BPS;
    }

    /**
     * What lenders own and the shares they hold, with the market's virtual offsets.
     */
    function _sharePrice(IsolatedLendingMarket market) internal view returns (uint256 assets, uint256 shares) {
        return (market.totalSupplyAssets() + 1, market.totalSupplyShares() + VIRTUAL_SHARES);
    }
}

contract LendingVaultMarketHandler is LendingVaultMarketSetup {
    address internal constant KEEPER = address(0x6EE9);

    IsolatedLendingMarket public immutable market;
    MockERC20Dec public immutable col;
    MockERC20Dec public immutable bor;
    LendingVaultMarketOracle public immutable oracle;
    address[4] internal actors = [address(0xA11CE), address(0xB0B), address(0xCA401), address(0xD0D0)];

    uint256 public donatedBor;
    uint256 public donatedCol;
    /**
     * How many of each call went through, so a run that never reaches a path shows.
     */
    uint256 public borrows;
    uint256 public repays;
    uint256 public liquidations;
    uint256 public writeOffs;
    /**
     * The first rule a call broke, empty while none has.
     */
    string public broken;

    constructor() {
        (market, col, bor, oracle) = _openMarket();
        for (uint256 i = 0; i < actors.length; i++) {
            vm.prank(actors[i]);
            col.approve(address(market), type(uint256).max);
            vm.prank(actors[i]);
            bor.approve(address(market), type(uint256).max);
        }
        vm.prank(KEEPER);
        bor.approve(address(market), type(uint256).max);
    }

    function actorCount() external pure returns (uint256) {
        return 4;
    }

    function actorAt(uint256 i) external view returns (address) {
        return actors[i];
    }

    function supply(uint256 who, uint256 amount) external {
        address a = _start(who);
        amount = _bound(amount, 1, 1e12 * BOR_UNIT);
        bor.mint(a, amount);
        (uint256 a0, uint256 s0) = _sharePrice(market);
        uint256 before = market.supplySharesOf(a);
        vm.prank(a);
        try market.supplyLiquidity(amount) {}
        catch {
            return;
        }
        uint256 minted = market.supplySharesOf(a) - before;
        (uint256 a1, uint256 s1) = _sharePrice(market);
        _noDrop(a0, s0, a1, s1, "supply lowered the share price");
        if ((minted * a1) / s1 > amount) _break("supply minted shares worth more than the deposit");
    }

    function withdraw(uint256 who, uint256 amount) external {
        address a = _start(who);
        uint256 have = market.supplyOf(a);
        if (have == 0) return;
        amount = _bound(amount, 1, have);
        (uint256 a0, uint256 s0) = _sharePrice(market);
        uint256 shares0 = market.supplySharesOf(a);
        uint256 bal0 = bor.balanceOf(a);
        vm.prank(a);
        try market.withdrawLiquidity(amount) returns (uint256 burned) {
            if (bor.balanceOf(a) - bal0 != amount) _break("withdraw paid a different amount");
            if (shares0 - market.supplySharesOf(a) != burned) _break("withdraw burned other shares than it said");
            if (amount * s0 > burned * a0) _break("withdraw paid more than the shares it burned were worth");
            (uint256 a1, uint256 s1) = _sharePrice(market);
            _noDrop(a0, s0, a1, s1, "withdraw lowered the share price");
        } catch {}
    }

    function redeem(uint256 who, uint256 shares) external {
        address a = _start(who);
        uint256 held = market.supplySharesOf(a);
        if (held == 0) return;
        shares = _bound(shares, 1, held);
        (uint256 a0, uint256 s0) = _sharePrice(market);
        uint256 bal0 = bor.balanceOf(a);
        vm.prank(a);
        try market.redeemLiquidity(shares) returns (uint256 got) {
            if (bor.balanceOf(a) - bal0 != got) _break("redeem paid a different amount");
            if (got * s0 > shares * a0) _break("redeem paid more than the shares were worth");
            (uint256 a1, uint256 s1) = _sharePrice(market);
            _noDrop(a0, s0, a1, s1, "redeem lowered the share price");
        } catch {}
    }

    function depositCollateral(uint256 who, uint256 amount) external {
        address a = _start(who);
        amount = _bound(amount, 1, 1e12 * COL_UNIT);
        col.mint(a, amount);
        vm.prank(a);
        try market.depositCollateral(amount) {} catch {}
    }

    function withdrawCollateral(uint256 who, uint256 amount) external {
        address a = _start(who);
        uint256 have = market.collateralOf(a);
        if (have == 0) return;
        amount = _bound(amount, 1, have);
        vm.prank(a);
        try market.withdrawCollateral(amount) {
            if (!_healthyAt(market, oracle, a, MAX_LTV)) _break("collateral left a loan over its limit");
        } catch {}
    }

    function borrow(uint256 who, uint256 amount) external {
        address a = _start(who);
        uint256 cash = market.totalCash();
        if (cash == 0) return;
        // Up to a tenth past what the collateral allows, so loans open at the limit and some are refused.
        uint256 room = (market.collateralOf(a) * oracle.price(address(col)) * MAX_LTV * BOR_UNIT)
            / (COL_UNIT * BPS * oracle.price(address(bor)));
        room = room > market.debtOf(a) ? room - market.debtOf(a) : 0;
        amount = _bound(amount, 1, room + room / 10 + 1);
        if (amount > cash) amount = cash;
        uint256 debt0 = market.debtOf(a);
        uint256 backing0 = market.totalCash() + market.totalDebt();
        vm.prank(a);
        try market.borrow(amount) {
            borrows++;
            if (market.debtOf(a) < debt0 + amount) _break("a borrower owes less than it took");
            if (!_healthyAt(market, oracle, a, MAX_LTV)) _break("a loan opened over its limit");
            if (market.totalCash() + market.totalDebt() < backing0) _break("a borrow shrank cash plus debt");
        } catch {}
    }

    function repay(uint256 who, uint256 amount) external {
        address a = _start(who);
        uint256 debt0 = market.debtOf(a);
        if (debt0 == 0) return;
        amount = _bound(amount, 1, debt0 + debt0 / 10 + 1);
        bor.mint(a, amount);
        uint256 bal0 = bor.balanceOf(a);
        uint256 backing0 = market.totalCash() + market.totalDebt();
        vm.prank(a);
        try market.repay(amount) {
            repays++;
            uint256 paid = bal0 - bor.balanceOf(a);
            if (paid > debt0) _break("repay took more than the debt");
            if (debt0 - market.debtOf(a) > paid) _break("repay cleared more debt than it was paid");
            if (market.totalCash() + market.totalDebt() < backing0) _break("a repay shrank cash plus debt");
        } catch {}
    }

    function liquidate(uint256 who, uint256 amount) external {
        address b = _start(who);
        uint256 debt0 = market.debtOf(b);
        if (debt0 == 0) return;
        bool healthy = _healthyAt(market, oracle, b, LIQ_THRESHOLD);
        amount = _bound(amount, 1, debt0);
        bor.mint(KEEPER, amount);
        uint256 bor0 = bor.balanceOf(KEEPER);
        uint256 col0 = col.balanceOf(KEEPER);
        (uint256 a0, uint256 s0) = _sharePrice(market);
        vm.prank(KEEPER);
        try market.liquidate(b, amount) {
            liquidations++;
            if (healthy) _break("a healthy loan was liquidated");
            uint256 repaid = bor0 - bor.balanceOf(KEEPER);
            uint256 seized = col.balanceOf(KEEPER) - col0;
            if (repaid > debt0) _break("a keeper repaid more than the debt");
            // Seized value never beats the repaid value plus the bonus.
            if (
                seized * oracle.price(address(col)) * BPS * BOR_UNIT
                    > repaid * oracle.price(address(bor)) * (BPS + LIQ_BONUS) * COL_UNIT
            ) _break("a keeper seized more than the repaid value and its bonus");
            if (market.collateralOf(b) > 0) {
                (uint256 a1, uint256 s1) = _sharePrice(market);
                _noDrop(a0, s0, a1, s1, "a liquidation without a write-off lowered the share price");
            } else {
                writeOffs++;
                if (market.debtSharesOf(b) != 0) _break("a borrower kept debt after its last collateral was seized");
            }
        } catch {
            // Nothing but health may stop a keeper who brings the repayment.
            if (!healthy) _break("an unhealthy loan could not be liquidated");
        }
    }

    function movePrice(uint256 seed) external {
        _start(0);
        oracle.set(address(col), _bound(seed, 0.02e18, 3e18));
    }

    function passTime(uint256 secs) external {
        vm.warp(block.timestamp + _bound(secs, 1, 30 days));
    }

    function donate(uint256 amount, bool collateral) external {
        _start(0);
        amount = _bound(amount, 1, 1e9 * BOR_UNIT);
        (uint256 a0, uint256 s0) = _sharePrice(market);
        if (collateral) {
            col.mint(address(this), amount);
            col.transfer(address(market), amount);
            donatedCol += amount;
        } else {
            bor.mint(address(this), amount);
            bor.transfer(address(market), amount);
            donatedBor += amount;
        }
        (uint256 a1, uint256 s1) = _sharePrice(market);
        if (a0 != a1 || s0 != s1) _break("tokens sent straight to the market moved the share price");
    }

    /**
     * Accrues first, so every check below reads current books, and checks the accrual itself.
     */
    function _start(uint256 who) internal returns (address) {
        uint256 lent0 = market.totalSupplyAssets();
        uint256 reserve0 = market.reserveBalance();
        uint256 debt0 = market.totalDebt();
        market.accrue();
        uint256 grew = market.totalDebt() - debt0;
        uint256 credited = market.totalSupplyAssets() - lent0;
        uint256 reserved = market.reserveBalance() - reserve0;
        if (credited + reserved > grew) _break("interest credited more than the debt grew");
        if (reserved > (grew * RESERVE_CUT) / BPS) _break("the reserve took more than its cut");
        return actors[who % actors.length];
    }

    /**
     * (a1 / s1) >= (a0 / s0): what one share is worth never falls.
     */
    function _noDrop(uint256 a0, uint256 s0, uint256 a1, uint256 s1, string memory why) internal {
        if (a1 * s0 < a0 * s1) _break(why);
    }

    function _break(string memory why) internal {
        if (bytes(broken).length == 0) broken = why;
    }
}

contract LendingVaultMarketInvariantTest is LendingVaultMarketSetup {
    LendingVaultMarketHandler internal handler;
    IsolatedLendingMarket internal market;

    function setUp() public {
        vm.warp(1_000_000);
        handler = new LendingVaultMarketHandler();
        market = handler.market();
    }

    function targetContracts() public view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    // Catches: a supply, withdraw, redeem, borrow, repay or liquidation that rounds for the caller (shares or debt for free,
    // a share price that falls, a healthy loan liquidated, a seizure over its bonus); the fixed-sequence tests miss orderings.
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_no_call_rounds_for_the_caller() public view {
        string memory why = handler.broken();
        require(bytes(why).length == 0, why);
    }

    // Catches: lenders credited with more than the cash and debt behind them (interest, write-offs and exits in any order).
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_lenders_are_backed_by_cash_and_debt() public view {
        require(market.totalSupplyAssets() <= market.totalCash() + market.totalDebt(), "lenders own more than is there");
    }

    // Catches: recorded cash or collateral drifting from what the market holds, so the last lender or borrower is stranded.
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_the_market_holds_what_it_records() public view {
        MockERC20Dec bor = handler.bor();
        MockERC20Dec col = handler.col();
        require(bor.balanceOf(address(market)) == market.totalCash() + handler.donatedBor(), "cash drifted");
        require(col.balanceOf(address(market)) == market.totalCollateral() + handler.donatedCol(), "collateral drifted");
    }

    // Catches: a share, a debt share or a unit of collateral created or lost outside a person's balance.
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_shares_debt_and_collateral_add_up() public view {
        uint256 supplyShares;
        uint256 debtShares;
        uint256 collateral;
        uint256 owed;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            address a = handler.actorAt(i);
            supplyShares += market.supplySharesOf(a);
            debtShares += market.debtSharesOf(a);
            collateral += market.collateralOf(a);
            owed += market.debtOf(a);
            if (market.debtSharesOf(a) > 0) require(market.collateralOf(a) > 0, "debt with no collateral behind it");
        }
        require(supplyShares == market.totalSupplyShares(), "supply shares");
        require(debtShares == market.totalDebtShares(), "debt shares");
        require(collateral == market.totalCollateral(), "collateral");
        require(owed >= market.totalDebt(), "borrowers owe less than lenders are credited");
    }

    /**
     * After every run: all debt repaid, every lender takes out all it owns, and the cash is there for each.
     */
    function afterInvariant() public {
        MockERC20Dec bor = handler.bor();
        market.accrue();
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            address a = handler.actorAt(i);
            uint256 debt = market.debtOf(a);
            if (debt == 0) continue;
            bor.mint(a, debt);
            vm.prank(a);
            market.repay(type(uint256).max);
            require(market.debtSharesOf(a) == 0, "a full repay left debt");
        }
        require(market.totalDebtShares() == 0, "debt left after every borrower repaid");
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            address a = handler.actorAt(i);
            uint256 shares = market.supplySharesOf(a);
            if (shares == 0) continue;
            uint256 owed = market.supplyOf(a);
            if (owed == 0) continue;
            vm.prank(a);
            require(market.redeemLiquidity(shares) == owed, "a lender got other than it owns");
        }
    }
}
