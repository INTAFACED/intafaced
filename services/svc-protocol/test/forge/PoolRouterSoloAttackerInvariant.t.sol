// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolFactory} from "../../contracts/amm/PoolFactory.sol";
import {LiquidityFactory} from "../../contracts/liquidity/LiquidityFactory.sol";
import {LiquidityPool} from "../../contracts/liquidity/LiquidityPool.sol";
import {LiquidityRouter} from "../../contracts/liquidity/LiquidityRouter.sol";
import {SovereignPermit} from "../../contracts/permit/SovereignPermit.sol";
import {SovereignRouter} from "../../contracts/router/SovereignRouter.sol";
import {SovereignRouterV2} from "../../contracts/router/SovereignRouterV2.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";
import {TestWrappedNative} from "../../contracts/test/TestWrappedNative.sol";
import {PoolRouterFuzzSelector, PoolRouterMath, prVm} from "./PoolRouterAttackKit.sol";

/// The surface the v1 pool (`amm/ConstantProductPool`) and the v2 pool (`liquidity/LiquidityPool`) share.
interface IPoolRouterPool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function feeBps() external view returns (uint16);
    function getReserves() external view returns (uint112, uint112, uint32);
    function totalSupply() external view returns (uint256);
    function balanceOf(address) external view returns (uint256);
    function getAmountOut(uint256 amountIn, address tokenIn) external view returns (uint256);
    function mint(address to, uint256 amount0Desired, uint256 amount1Desired) external returns (uint256);
    function burn(address to, uint256 liquidity) external returns (uint256, uint256);
    function swap(uint256 amount0Out, uint256 amount1Out, address to) external;
    function swapExactIn(address tokenIn, uint256 amountIn, uint256 minAmountOut, address to) external returns (uint256);
}

/**
 * One searcher against one pool that a passive provider seeded. The searcher is this contract: it holds its own
 * tokens and shares and tries every entry the pool and its routers offer, in any order the fuzzer picks. After each
 * call it records (never reverts on) a broken rule, so the invariants below can name it.
 */
contract PoolRouterSoloAttacker {
    using PoolRouterMath for uint256;

    IPoolRouterPool public immutable pool;
    MockERC20 public immutable t0;
    MockERC20 public immutable t1;
    bool public immutable isV2;
    LiquidityRouter public immutable liquidityRouter; // v2 only
    SovereignRouter public immutable routerV1;
    SovereignRouterV2 public immutable routerV2;

    // Rules broken after some call (the invariants require these to stay empty).
    string public reservesBroken;
    string public perShareBroken;
    string public kBroken;
    string public formulaBroken;

    constructor(
        IPoolRouterPool pool_,
        bool isV2_,
        LiquidityRouter liquidityRouter_,
        SovereignRouter routerV1_,
        SovereignRouterV2 routerV2_
    ) {
        pool = pool_;
        t0 = MockERC20(pool_.token0());
        t1 = MockERC20(pool_.token1());
        isV2 = isV2_;
        liquidityRouter = liquidityRouter_;
        routerV1 = routerV1_;
        routerV2 = routerV2_;
        t0.approve(address(pool_), type(uint256).max);
        t1.approve(address(pool_), type(uint256).max);
        t0.approve(address(routerV1_), type(uint256).max);
        t1.approve(address(routerV1_), type(uint256).max);
        t0.approve(address(routerV2_), type(uint256).max);
        t1.approve(address(routerV2_), type(uint256).max);
        if (isV2_) {
            t0.approve(address(liquidityRouter_), type(uint256).max);
            t1.approve(address(liquidityRouter_), type(uint256).max);
            LiquidityPool(address(pool_)).approve(address(liquidityRouter_), type(uint256).max);
        }
    }

    // ── bookkeeping ─────────────────────────────────────────────────────────

    struct Snap {
        uint256 r0;
        uint256 r1;
        uint256 supply;
    }

    function _snap() private view returns (Snap memory s) {
        (uint112 r0, uint112 r1,) = pool.getReserves();
        s = Snap(r0, r1, pool.totalSupply());
    }

    /// After a call: reserves equal balances (unless it only donated), and reserves per share have not fallen.
    function _after(Snap memory was, bool donation, bool isSwap) private {
        Snap memory now_ = _snap();
        uint256 b0 = t0.balanceOf(address(pool));
        uint256 b1 = t1.balanceOf(address(pool));
        if (!donation && (b0 != now_.r0 || b1 != now_.r1)) reservesBroken = "reserves differ from balances";
        if (now_.r0 > b0 || now_.r1 > b1) reservesBroken = "a reserve above the balance";
        if (!PoolRouterMath.perShareNotBelow(now_.r0, now_.r1, now_.supply, was.r0, was.r1, was.supply)) {
            perShareBroken = "reserves per share fell";
        }
        if (isSwap && !PoolRouterMath.kNotBelow(now_.r0, now_.r1, was.r0, was.r1)) kBroken = "k fell on a swap";
    }

    /// No donation is waiting in the pool: its balances equal its reserves, so a swap's input is only what was sent.
    function _clean() private view returns (bool) {
        (uint112 r0, uint112 r1,) = pool.getReserves();
        return t0.balanceOf(address(pool)) == r0 && t1.balanceOf(address(pool)) == r1;
    }

    function _tokenIn(bool zeroIn) private view returns (MockERC20) {
        return zeroIn ? t0 : t1;
    }

    function _held(bool zeroIn) private view returns (uint256) {
        return _tokenIn(zeroIn).balanceOf(address(this));
    }

    function _reservesFor(bool zeroIn) private view returns (uint256 rIn, uint256 rOut) {
        (uint112 r0, uint112 r1,) = pool.getReserves();
        (rIn, rOut) = zeroIn ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
    }

    // ── swaps ───────────────────────────────────────────────────────────────

    function swapExactIn(bool zeroIn, uint256 amountIn) external {
        uint256 held = _held(zeroIn);
        if (held == 0) return;
        amountIn = amountIn.bound(1, held);
        uint256 quote = pool.getAmountOut(amountIn, address(_tokenIn(zeroIn)));
        if (quote == 0) return;
        Snap memory was = _snap();
        uint256 got = pool.swapExactIn(address(_tokenIn(zeroIn)), amountIn, 1, address(this));
        if (got != quote) formulaBroken = "swapExactIn paid other than its quote";
        _after(was, false, true);
    }

    /// The low-level swap with any input sent and any output asked: it must never pay above the formula.
    function swapRaw(bool zeroIn, uint256 amountIn, uint256 amountOutAsked) external {
        uint256 held = _held(zeroIn);
        (uint256 rIn, uint256 rOut) = _reservesFor(zeroIn);
        if (held == 0 || rOut < 2) return;
        amountIn = amountIn.bound(0, held);
        uint256 fair = PoolRouterMath.amountOut(amountIn, rIn, rOut, pool.feeBps());
        // Ask near the fair output most of the time, so the edge (fair, fair + 1) is hit often.
        amountOutAsked = amountOutAsked % 4 == 0
            ? amountOutAsked.bound(1, rOut - 1)
            : (fair + (amountOutAsked % 3)).bound(1, rOut - 1);
        Snap memory was = _snap();
        bool clean = _clean();
        if (amountIn > 0) _tokenIn(zeroIn).transfer(address(pool), amountIn);
        if (zeroIn) pool.swap(0, amountOutAsked, address(this));
        else pool.swap(amountOutAsked, 0, address(this));
        if (clean && amountOutAsked > fair) formulaBroken = "a raw swap paid above the constant-product output";
        _after(was, false, true);
    }

    /// Many tiny raw swaps back and forth, each asking for exactly the formula's output (often zero, then skipped).
    function dustLoop(uint256 seed, uint256 rounds) external {
        rounds = rounds.bound(1, 12);
        Snap memory was = _snap();
        bool any;
        for (uint256 i = 0; i < rounds; i++) {
            bool zeroIn = (seed >> i) & 1 == 0;
            uint256 amountIn = (uint256(keccak256(abi.encode(seed, i))) % 5_000) + 1;
            if (_held(zeroIn) < amountIn) continue;
            (uint256 rIn, uint256 rOut) = _reservesFor(zeroIn);
            uint256 fair = PoolRouterMath.amountOut(amountIn, rIn, rOut, pool.feeBps());
            if (fair == 0 || fair >= rOut) continue;
            _tokenIn(zeroIn).transfer(address(pool), amountIn);
            if (zeroIn) pool.swap(0, fair, address(this));
            else pool.swap(fair, 0, address(this));
            any = true;
        }
        if (any) _after(was, false, true);
    }

    function routerV1Swap(bool zeroIn, uint256 amountIn) external {
        uint256 held = _held(zeroIn);
        if (held == 0) return;
        amountIn = amountIn.bound(1, held);
        uint256 quote = pool.getAmountOut(amountIn, address(_tokenIn(zeroIn)));
        if (quote == 0) return;
        Snap memory was = _snap();
        uint256 got = routerV1.swapExactIn(address(pool), address(_tokenIn(zeroIn)), amountIn, quote, address(this));
        if (got != quote) formulaBroken = "router v1 paid other than its quote";
        _after(was, false, true);
    }

    function routerV2ExactIn(bool zeroIn, uint256 amountIn) external {
        uint256 held = _held(zeroIn);
        if (held == 0) return;
        amountIn = amountIn.bound(1, held);
        (address[] memory path, address[] memory pools) = _route(zeroIn);
        uint256 quote = routerV2.quoteExactIn(path, pools, amountIn)[0];
        if (quote == 0) return;
        uint256[] memory mins = new uint256[](1);
        mins[0] = quote;
        Snap memory was = _snap();
        bool clean = _clean();
        uint256 got = routerV2.exactIn(_swapArgs(path, pools, amountIn, quote, mins));
        // A waiting donation of the input token is paid to this swap too, so only a clean pool must match exactly.
        if (got < quote || (clean && got != quote)) formulaBroken = "router v2 exactIn paid other than its quote";
        _after(was, false, true);
    }

    function routerV2ExactOut(bool zeroIn, uint256 amountOut) external {
        (, uint256 rOut) = _reservesFor(zeroIn);
        if (rOut < 2) return;
        amountOut = amountOut.bound(1, rOut / 2);
        (address[] memory path, address[] memory pools) = _route(zeroIn);
        uint256 cost = routerV2.quoteExactOut(path, pools, amountOut)[0];
        if (cost > _held(zeroIn)) return;
        MockERC20 out = zeroIn ? t1 : t0;
        uint256 outBefore = out.balanceOf(address(this));
        Snap memory was = _snap();
        bool clean = _clean();
        uint256 paid = routerV2.exactOut(_swapArgs(path, pools, amountOut, cost, new uint256[](0)));
        if (paid != cost || out.balanceOf(address(this)) - outBefore != amountOut) {
            formulaBroken = "router v2 exactOut paid or delivered other than its quote";
        }
        // The input it paid must be at least what the constant-product formula needs for that output.
        (uint256 rIn, uint256 rOut2) = (zeroIn ? was.r0 : was.r1, zeroIn ? was.r1 : was.r0);
        if (clean && PoolRouterMath.amountOut(paid, rIn, rOut2, pool.feeBps()) < amountOut) {
            formulaBroken = "router v2 exactOut delivered above what its input buys";
        }
        _after(was, false, true);
    }

    function _route(bool zeroIn) private view returns (address[] memory path, address[] memory pools) {
        path = new address[](2);
        pools = new address[](1);
        (path[0], path[1]) = zeroIn ? (address(t0), address(t1)) : (address(t1), address(t0));
        pools[0] = address(pool);
    }

    function _swapArgs(
        address[] memory path,
        address[] memory pools,
        uint256 amount,
        uint256 limit,
        uint256[] memory mins
    ) private view returns (SovereignRouterV2.Swap memory) {
        return SovereignRouterV2.Swap({
            path: path,
            pools: pools,
            amount: amount,
            limit: limit,
            minOutPerHop: mins,
            to: address(this),
            deadline: block.timestamp + 1,
            pull: SovereignRouterV2.Pull.Allowance,
            unwrapOut: false
        });
    }

    // ── liquidity ───────────────────────────────────────────────────────────

    /// A direct mint with any two amounts (not at the pool's ratio): the surplus side is the depositor's loss.
    function mintRaw(uint256 amount0, uint256 amount1) external {
        uint256 h0 = t0.balanceOf(address(this));
        uint256 h1 = t1.balanceOf(address(this));
        if (h0 == 0 || h1 == 0) return;
        amount0 = amount0.bound(1, h0);
        amount1 = amount1.bound(1, h1);
        Snap memory was = _snap();
        pool.mint(address(this), amount0, amount1);
        _after(was, false, false);
    }

    function burnRaw(uint256 part) external {
        uint256 shares = pool.balanceOf(address(this));
        if (shares == 0) return;
        part = part.bound(1, shares);
        Snap memory was = _snap();
        pool.burn(address(this), part);
        _after(was, false, false);
    }

    function routerAdd(uint256 amount0, uint256 amount1) external {
        if (!isV2) return;
        uint256 h0 = t0.balanceOf(address(this));
        uint256 h1 = t1.balanceOf(address(this));
        if (h0 == 0 || h1 == 0) return;
        amount0 = amount0.bound(1, h0);
        amount1 = amount1.bound(1, h1);
        Snap memory was = _snap();
        liquidityRouter.addLiquidity(
            LiquidityPool(address(pool)), amount0, amount1, 0, 0, 1, address(this), block.timestamp
        );
        _after(was, false, false);
    }

    function routerRemove(uint256 part) external {
        if (!isV2) return;
        uint256 shares = pool.balanceOf(address(this));
        if (shares == 0) return;
        part = part.bound(1, shares);
        Snap memory was = _snap();
        liquidityRouter.removeLiquidity(LiquidityPool(address(pool)), part, 0, 0, address(this), block.timestamp);
        _after(was, false, false);
    }

    function routerSwapAndAdd(bool zeroIn, uint256 amountIn) external {
        if (!isV2) return;
        uint256 held = _held(zeroIn);
        if (held < 2) return;
        amountIn = amountIn.bound(2, held);
        Snap memory was = _snap();
        liquidityRouter.swapAndAdd(
            LiquidityPool(address(pool)), address(_tokenIn(zeroIn)), amountIn, 1, address(this), block.timestamp
        );
        _after(was, false, false);
    }

    // ── donations ───────────────────────────────────────────────────────────

    function donate(bool zero, uint256 amount) external {
        uint256 held = _held(zero);
        if (held == 0) return;
        amount = amount.bound(1, held);
        Snap memory was = _snap();
        _tokenIn(zero).transfer(address(pool), amount);
        _after(was, true, false);
    }

    function skim() external {
        if (!isV2) return;
        Snap memory was = _snap();
        LiquidityPool(address(pool)).skim(address(this));
        _after(was, false, false);
    }

    function sync() external {
        if (!isV2) return;
        Snap memory was = _snap();
        LiquidityPool(address(pool)).sync();
        _after(was, false, false);
    }

    // ── valuation ───────────────────────────────────────────────────────────

    /// What this searcher holds, its shares counted as a burn would pay them, valued at price r0Open : r1Open.
    function valueAt(uint256 r0Open, uint256 r1Open) external view returns (uint256) {
        uint256 a0 = t0.balanceOf(address(this));
        uint256 a1 = t1.balanceOf(address(this));
        uint256 shares = pool.balanceOf(address(this));
        if (shares > 0) {
            uint256 supply = pool.totalSupply();
            a0 += (shares * t0.balanceOf(address(pool))) / supply;
            a1 += (shares * t1.balanceOf(address(pool))) / supply;
        }
        // In token0 units, scaled by r1Open: a0 + a1 * r0Open / r1Open.
        return a0 * r1Open + a1 * r0Open;
    }
}

/**
 * The searcher's invariants (Nino's point 7 attack tests). A passive provider seeds the pool; then the searcher alone
 * swaps (pool, raw, both routers), adds and removes (raw and through the router), donates, skims and syncs:
 *
 *   · nobody leaves with more than they put in: at the opening price, the searcher never ends ahead
 *   · reserves equal the pool's balances after every call but a donation, and never exceed them
 *   · reserves per share never fall, and k never falls on a swap (fees only add to it)
 *   · every swap pays at most the constant-product output for its input, and the routers pay exactly their quote
 *   · the routers hold nothing after any call, and shares add up to the supply
 */
abstract contract PoolRouterSoloAttackerBase {
    uint256 internal constant SEED0 = 1_000_000e18;
    uint256 internal constant SEED1 = 3_000_000e18;
    uint256 internal constant WAR_CHEST = 50_000_000e18;
    address internal constant PASSIVE_LP = address(0x1F00);

    MockERC20 internal tokenA;
    MockERC20 internal tokenB;
    IPoolRouterPool internal pool;
    LiquidityRouter internal liquidityRouter;
    SovereignRouter internal routerV1;
    SovereignRouterV2 internal routerV2;
    PoolRouterSoloAttacker internal attacker;

    uint256 internal r0Open;
    uint256 internal r1Open;
    uint256 internal supplyOpen;
    uint256 internal valueOpen;

    function _isV2() internal pure virtual returns (bool);
    function _fee() internal pure virtual returns (uint16);

    function setUp() public {
        tokenA = new MockERC20();
        tokenB = new MockERC20();
        routerV1 = new SovereignRouter();
        routerV2 = new SovereignRouterV2(address(new TestWrappedNative()), address(new SovereignPermit()));

        if (_isV2()) {
            LiquidityFactory factory = new LiquidityFactory();
            liquidityRouter = new LiquidityRouter(factory);
            pool = IPoolRouterPool(factory.createPool(address(tokenA), address(tokenB), _fee()));
        } else {
            pool = IPoolRouterPool(new PoolFactory().createPool(address(tokenA), address(tokenB), _fee()));
        }

        MockERC20 t0 = MockERC20(pool.token0());
        MockERC20 t1 = MockERC20(pool.token1());
        t0.mint(PASSIVE_LP, SEED0);
        t1.mint(PASSIVE_LP, SEED1);
        prVm.startPrank(PASSIVE_LP);
        t0.approve(address(pool), SEED0);
        t1.approve(address(pool), SEED1);
        pool.mint(PASSIVE_LP, SEED0, SEED1);
        prVm.stopPrank();

        attacker = new PoolRouterSoloAttacker(pool, _isV2(), liquidityRouter, routerV1, routerV2);
        t0.mint(address(attacker), WAR_CHEST);
        t1.mint(address(attacker), WAR_CHEST);

        (uint112 r0, uint112 r1,) = pool.getReserves();
        (r0Open, r1Open, supplyOpen) = (r0, r1, pool.totalSupply());
        valueOpen = attacker.valueAt(r0Open, r1Open);
    }

    function targetContracts() public view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(attacker);
    }

    function targetSelectors() public view returns (PoolRouterFuzzSelector[] memory out) {
        bool v2 = _isV2();
        bytes4[] memory s = new bytes4[](v2 ? 14 : 9);
        s[0] = PoolRouterSoloAttacker.swapExactIn.selector;
        s[1] = PoolRouterSoloAttacker.swapRaw.selector;
        s[2] = PoolRouterSoloAttacker.dustLoop.selector;
        s[3] = PoolRouterSoloAttacker.routerV1Swap.selector;
        s[4] = PoolRouterSoloAttacker.routerV2ExactIn.selector;
        s[5] = PoolRouterSoloAttacker.routerV2ExactOut.selector;
        s[6] = PoolRouterSoloAttacker.mintRaw.selector;
        s[7] = PoolRouterSoloAttacker.burnRaw.selector;
        s[8] = PoolRouterSoloAttacker.donate.selector;
        if (v2) {
            s[9] = PoolRouterSoloAttacker.routerAdd.selector;
            s[10] = PoolRouterSoloAttacker.routerRemove.selector;
            s[11] = PoolRouterSoloAttacker.routerSwapAndAdd.selector;
            s[12] = PoolRouterSoloAttacker.skim.selector;
            s[13] = PoolRouterSoloAttacker.sync.selector;
        }
        out = new PoolRouterFuzzSelector[](1);
        out[0] = PoolRouterFuzzSelector(address(attacker), s);
    }

    // Catches: any sequence of swaps, raw swaps, router swaps, adds, removes, donations, skims and syncs that leaves one account ahead at the opening price (rounding toward the caller, a fee missing from K, a router paying above its quote); the other tests check one call at a time.
    function invariant_the_searcher_never_ends_ahead_at_the_opening_price() public view {
        require(attacker.valueAt(r0Open, r1Open) <= valueOpen, "the searcher left with more than it put in");
    }

    // Catches: a call that leaves reserves stale, lowers k on a swap, or lowers reserves per share (a burn or mint rounding toward the caller); fixed-amount tests miss the orders that expose it.
    function invariant_reserves_match_balances_and_k_never_falls_outside_fees() public view {
        require(bytes(attacker.reservesBroken()).length == 0, attacker.reservesBroken());
        require(bytes(attacker.perShareBroken()).length == 0, attacker.perShareBroken());
        require(bytes(attacker.kBroken()).length == 0, attacker.kBroken());
        require(bytes(attacker.formulaBroken()).length == 0, attacker.formulaBroken());
        (uint112 r0, uint112 r1,) = pool.getReserves();
        require(r0 <= MockERC20(pool.token0()).balanceOf(address(pool)), "reserve0 above balance");
        require(r1 <= MockERC20(pool.token1()).balanceOf(address(pool)), "reserve1 above balance");
        require(
            PoolRouterMath.perShareNotBelow(r0, r1, pool.totalSupply(), r0Open, r1Open, supplyOpen),
            "reserves per share below the opening"
        );
    }

    // Catches: a router keeping a caller's tokens or native between calls, or shares that no longer add up to the supply; nothing else checks this after arbitrary call orders.
    function invariant_routers_hold_nothing_and_shares_add_up() public view {
        address[3] memory routers = [address(routerV1), address(routerV2), address(liquidityRouter)];
        for (uint256 i = 0; i < 3; i++) {
            if (routers[i] == address(0)) continue; // the v1 pool has no liquidity router
            require(tokenA.balanceOf(routers[i]) == 0 && tokenB.balanceOf(routers[i]) == 0, "a router kept tokens");
            require(routers[i].balance == 0, "a router kept native");
        }
        uint256 held = pool.balanceOf(PASSIVE_LP) + pool.balanceOf(address(attacker)) + pool.balanceOf(address(0));
        require(held == pool.totalSupply(), "shares do not add up to the supply");
        require(pool.balanceOf(PASSIVE_LP) == supplyOpen - 1_000, "the passive provider's shares moved");
        require(pool.balanceOf(address(0)) == 1_000, "the locked minimum moved");
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 50
contract PoolRouterSoloAttackerV2Fee30InvariantTest is PoolRouterSoloAttackerBase {
    function _isV2() internal pure override returns (bool) {
        return true;
    }

    function _fee() internal pure override returns (uint16) {
        return 30;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 50
contract PoolRouterSoloAttackerV2Fee0InvariantTest is PoolRouterSoloAttackerBase {
    function _isV2() internal pure override returns (bool) {
        return true;
    }

    function _fee() internal pure override returns (uint16) {
        return 0;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 50
contract PoolRouterSoloAttackerV1Fee30InvariantTest is PoolRouterSoloAttackerBase {
    function _isV2() internal pure override returns (bool) {
        return false;
    }

    function _fee() internal pure override returns (uint16) {
        return 30;
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 50
contract PoolRouterSoloAttackerV1Fee0InvariantTest is PoolRouterSoloAttackerBase {
    function _isV2() internal pure override returns (bool) {
        return false;
    }

    function _fee() internal pure override returns (uint16) {
        return 0;
    }
}
