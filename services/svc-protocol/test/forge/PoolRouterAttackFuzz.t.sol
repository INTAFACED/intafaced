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
import {PoolRouterMath, prVm} from "./PoolRouterAttackKit.sol";
import {IPoolRouterPool} from "./PoolRouterSoloAttackerInvariant.t.sol";

/// A TEST token that calls back into a target from inside its own transfers, the way a hook token (ERC-777 style) can.
contract PoolRouterHookToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    uint8 public constant decimals = 18;

    address public target;
    bytes public reentry;
    bool public armed;
    bool public attempted;
    bool public reentered;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    /// The next transfer or transferFrom calls `target` with `data` once, and records whether that call went through.
    function arm(address target_, bytes calldata data) external {
        (target, reentry, armed) = (target_, data, true);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        _hook();
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= amount, "allowance");
            allowance[from][msg.sender] = allowed - amount;
        }
        _move(from, to, amount);
        _hook();
        return true;
    }

    function _move(address from, address to, uint256 amount) private {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }

    function _hook() private {
        if (!armed) return;
        armed = false;
        attempted = true;
        (bool ok,) = target.call(reentry);
        if (ok) reentered = true;
    }
}

/**
 * The sequences a searcher would try against the pools and routers, one per test, with random amounts, fees and pool
 * versions (Nino's point 7 attack tests). TEST tokens only. Each test states what must hold whatever the inputs:
 * mostly that nobody (or no group acting together) leaves with more than they put in, valued at the price before the
 * attack, which is what a constant-product pool whose reserves per share never fall guarantees.
 */
/// forge-config: default.fuzz.runs = 256
contract PoolRouterAttackFuzzTest {
    using PoolRouterMath for uint256;

    address internal constant LP = address(0x1F00);
    address internal constant SEARCHER = address(0xA77AC4);
    address internal constant VICTIM = address(0xB0B);
    uint256 internal constant FUNDS = 1e33;

    MockERC20 internal tokenA;
    MockERC20 internal tokenB;
    MockERC20 internal tokenC;
    PoolFactory internal v1Factory;
    LiquidityFactory internal v2Factory;
    LiquidityRouter internal liquidityRouter;
    SovereignRouter internal routerV1;
    SovereignRouterV2 internal routerV2;

    function setUp() public {
        tokenA = new MockERC20();
        tokenB = new MockERC20();
        tokenC = new MockERC20();
        v1Factory = new PoolFactory();
        v2Factory = new LiquidityFactory();
        liquidityRouter = new LiquidityRouter(v2Factory);
        routerV1 = new SovereignRouter();
        routerV2 = new SovereignRouterV2(address(new TestWrappedNative()), address(new SovereignPermit()));
        _fund(LP);
        _fund(SEARCHER);
        _fund(VICTIM);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    function _fund(address who) internal {
        MockERC20[3] memory ts = [tokenA, tokenB, tokenC];
        prVm.startPrank(who);
        for (uint256 i = 0; i < 3; i++) {
            ts[i].mint(who, FUNDS);
            ts[i].approve(address(liquidityRouter), type(uint256).max);
            ts[i].approve(address(routerV1), type(uint256).max);
            ts[i].approve(address(routerV2), type(uint256).max);
        }
        prVm.stopPrank();
    }

    /// A pool of (x, y) at `fee`, v1 or v2, seeded by LP with sx of x and sy of y. Everyone approves it.
    function _pool(bool v2, MockERC20 x, MockERC20 y, uint16 fee, uint256 sx, uint256 sy)
        internal
        returns (IPoolRouterPool pool)
    {
        pool = v2
            ? IPoolRouterPool(v2Factory.createPool(address(x), address(y), fee))
            : IPoolRouterPool(v1Factory.createPool(address(x), address(y), fee));
        address[3] memory people = [LP, SEARCHER, VICTIM];
        for (uint256 i = 0; i < 3; i++) {
            prVm.startPrank(people[i]);
            x.approve(address(pool), type(uint256).max);
            y.approve(address(pool), type(uint256).max);
            if (v2) LiquidityPool(address(pool)).approve(address(liquidityRouter), type(uint256).max);
            prVm.stopPrank();
        }
        if (sx > 0) {
            (uint256 a0, uint256 a1) = pool.token0() == address(x) ? (sx, sy) : (sy, sx);
            prVm.prank(LP);
            pool.mint(LP, a0, a1);
        }
    }

    function _t0(IPoolRouterPool pool) internal view returns (MockERC20) {
        return MockERC20(pool.token0());
    }

    function _t1(IPoolRouterPool pool) internal view returns (MockERC20) {
        return MockERC20(pool.token1());
    }

    function _reserves(IPoolRouterPool pool) internal view returns (uint256 r0, uint256 r1) {
        (uint112 a, uint112 b,) = pool.getReserves();
        (r0, r1) = (a, b);
    }

    /// What `who` holds of the pool's two tokens plus its shares counted as a burn pays them, valued at r0 : r1.
    function _value(address who, IPoolRouterPool pool, uint256 r0, uint256 r1) internal view returns (uint256) {
        uint256 a0 = _t0(pool).balanceOf(who);
        uint256 a1 = _t1(pool).balanceOf(who);
        uint256 shares = pool.balanceOf(who);
        if (shares > 0) {
            uint256 supply = pool.totalSupply();
            a0 += (shares * _t0(pool).balanceOf(address(pool))) / supply;
            a1 += (shares * _t1(pool).balanceOf(address(pool))) / supply;
        }
        return a0 * r1 + a1 * r0;
    }

    function _fee(uint256 x) internal pure returns (uint16) {
        return uint16(x.bound(0, 1000));
    }

    function _reservesPerShareKept(IPoolRouterPool pool, uint256 r0Was, uint256 r1Was, uint256 supplyWas)
        internal
        view
        returns (bool)
    {
        (uint256 r0, uint256 r1) = _reserves(pool);
        return PoolRouterMath.perShareNotBelow(r0, r1, pool.totalSupply(), r0Was, r1Was, supplyWas);
    }

    // ── sandwiching ─────────────────────────────────────────────────────────

    struct Sandwich {
        uint256 r0;
        uint256 r1;
        uint256 supply;
        uint256 before;
        uint256 quote;
        uint256 minOut;
        uint256 bought;
    }

    /**
     * Front-run, victim, back-run. The victim gets at least their minimum or nothing moves for them, and the searcher
     * and victim together never end ahead at the price before the attack: the searcher takes at most what the victim
     * gave up, and the providers lose nothing.
     */
    // Catches: a pool that pays a front-run victim below their minimum, or lets a sandwich take more than the victim gave up (from the providers); SwapMinOut.t.sol checks the minimum on fixed amounts with nobody trading first.
    function testFuzz_a_sandwich_takes_no_more_than_the_victim_gave_up(
        bool v2,
        uint256 fee,
        uint256 seed0,
        uint256 seed1,
        uint256 front,
        uint256 victimIn,
        uint256 slipBps
    ) public {
        IPoolRouterPool pool = _pool(v2, tokenA, tokenB, _fee(fee), seed0.bound(1e18, 1e30), seed1.bound(1e18, 1e30));
        MockERC20 t0 = _t0(pool);
        Sandwich memory s;
        (s.r0, s.r1) = _reserves(pool);
        s.supply = pool.totalSupply();
        s.before = _value(SEARCHER, pool, s.r0, s.r1) + _value(VICTIM, pool, s.r0, s.r1);
        victimIn = victimIn.bound(1e6, s.r0 * 2);
        s.quote = pool.getAmountOut(victimIn, address(t0));
        prVm.assume(s.quote > 0);
        s.minOut = (s.quote * (10_000 - slipBps.bound(0, 5_000))) / 10_000;
        if (s.minOut == 0) s.minOut = 1;

        front = front.bound(1, s.r0 * 10);
        prVm.assume(pool.getAmountOut(front, address(t0)) > 0);
        prVm.prank(SEARCHER);
        s.bought = pool.swapExactIn(address(t0), front, 1, SEARCHER);

        uint256 victimGot = _t1(pool).balanceOf(VICTIM);
        prVm.prank(VICTIM);
        try pool.swapExactIn(address(t0), victimIn, s.minOut, VICTIM) returns (uint256 got) {
            require(got >= s.minOut, "the victim got less than their minimum");
            require(_t1(pool).balanceOf(VICTIM) - victimGot == got, "the victim was paid other than reported");
        } catch {}

        address t1 = address(_t1(pool));
        if (pool.getAmountOut(s.bought, t1) > 0) {
            prVm.prank(SEARCHER);
            pool.swapExactIn(t1, s.bought, 1, SEARCHER);
        }

        uint256 afterAll = _value(SEARCHER, pool, s.r0, s.r1) + _value(VICTIM, pool, s.r0, s.r1);
        require(afterAll <= s.before, "searcher and victim together left with more than they put in");
        require(_reservesPerShareKept(pool, s.r0, s.r1, s.supply), "providers lost to the sandwich");
    }

    /// The same sandwich on SovereignRouterV2 with the victim's minimum on the last hop of a two-hop path.
    // Catches: SovereignRouterV2 ignoring a path's last-hop minimum after a front-run, or keeping the input of a path it refused; no Forge test drives this router.
    function testFuzz_a_sandwich_on_a_router_path_still_pays_the_victim_their_minimum(
        bool v2First,
        bool v2Second,
        uint256 front,
        uint256 victimIn,
        uint256 slipBps
    ) public {
        IPoolRouterPool ab = _pool(v2First, tokenA, tokenB, 30, 1e27, 2e27);
        IPoolRouterPool bc = _pool(v2Second, tokenB, tokenC, 5, 3e27, 1e27);
        address[] memory path = new address[](3);
        (path[0], path[1], path[2]) = (address(tokenA), address(tokenB), address(tokenC));
        address[] memory pools = new address[](2);
        (pools[0], pools[1]) = (address(ab), address(bc));

        victimIn = victimIn.bound(1e9, 1e27);
        uint256[] memory quote = routerV2.quoteExactIn(path, pools, victimIn);
        uint256 minOut = (quote[1] * (10_000 - slipBps.bound(0, 5_000))) / 10_000;
        prVm.assume(minOut > 0);

        // The searcher moves the second pool against the victim first.
        front = front.bound(1, 5e27);
        prVm.assume(bc.getAmountOut(front, address(tokenB)) > 0);
        prVm.prank(SEARCHER);
        bc.swapExactIn(address(tokenB), front, 1, SEARCHER);

        uint256[] memory mins = new uint256[](2);
        mins[1] = minOut;
        mins[0] = 1;
        uint256 cBefore = tokenC.balanceOf(VICTIM);
        uint256 aBefore = tokenA.balanceOf(VICTIM);
        prVm.prank(VICTIM);
        try routerV2.exactIn(_swap(path, pools, victimIn, minOut, mins, VICTIM)) returns (uint256 got) {
            require(got >= minOut, "the victim got less than their minimum");
            require(tokenC.balanceOf(VICTIM) - cBefore == got, "the victim was paid other than reported");
        } catch {
            require(tokenA.balanceOf(VICTIM) == aBefore, "a refused path still took the victim's input");
        }
        _routersEmpty();
    }

    // ── liquidity around swaps ──────────────────────────────────────────────

    struct Jit {
        uint256 r0;
        uint256 r1;
        uint256 supply;
        uint256 before;
        uint256 shares;
    }

    /**
     * Just-in-time liquidity: add right before a victim's swap and remove right after. The victim still gets exactly
     * the quote it saw, the passive provider loses nothing per share, and searcher plus victim never end ahead.
     */
    // Catches: mint or burn rounding that lets liquidity added just before a swap and removed just after take value from the passive provider; Liquidity.t.sol's add-then-remove fuzz has no swap in between.
    function testFuzz_liquidity_added_around_a_swap_takes_nothing_from_the_providers(
        bool v2,
        uint256 fee,
        uint256 seed0,
        uint256 seed1,
        uint256 jit,
        uint256 victimIn
    ) public {
        IPoolRouterPool pool = _pool(v2, tokenA, tokenB, _fee(fee), seed0.bound(1e12, 1e28), seed1.bound(1e12, 1e28));
        Jit memory j;
        (j.r0, j.r1) = _reserves(pool);
        j.supply = pool.totalSupply();
        j.before = _value(SEARCHER, pool, j.r0, j.r1) + _value(VICTIM, pool, j.r0, j.r1);

        // The searcher adds up to 50x the pool at its exact ratio.
        uint256 add0 = jit.bound(1e6, j.r0 * 50);
        uint256 add1 = (add0 * j.r1) / j.r0 + 1;
        prVm.prank(SEARCHER);
        try pool.mint(SEARCHER, add0, add1) returns (uint256 minted) {
            j.shares = minted;
        } catch {
            return;
        }

        victimIn = victimIn.bound(1, j.r0 * 3);
        address t0 = pool.token0();
        uint256 quote = pool.getAmountOut(victimIn, t0);
        if (quote > 0) {
            prVm.prank(VICTIM);
            require(pool.swapExactIn(t0, victimIn, quote, VICTIM) == quote, "the victim got other than quoted");
        }
        // A burn that would pay zero of one side is refused; the shares then still count in the searcher's value.
        prVm.prank(SEARCHER);
        try pool.burn(SEARCHER, j.shares) {} catch {}

        require(
            _value(SEARCHER, pool, j.r0, j.r1) + _value(VICTIM, pool, j.r0, j.r1) <= j.before,
            "searcher and victim together left with more than they put in"
        );
        require(_reservesPerShareKept(pool, j.r0, j.r1, j.supply), "the passive provider lost per share");
    }

    struct SwapAdd {
        LiquidityPool lp;
        uint256 r0;
        uint256 r1;
        uint256 supply;
        uint256 before;
        uint256 minShares;
        uint256 bought;
        address frontIn;
        address backIn;
    }

    /// A sandwiched swap-and-add (v2) mints at least the person's minimum or reverts, and the sandwich is bounded.
    // Catches: swapAndAdd minting below the person's minimum shares once the price was moved before it; Liquidity.t.sol tests swapAndAdd only at an untouched price.
    function testFuzz_a_sandwiched_swap_and_add_gets_its_minimum_shares_or_nothing(
        uint256 fee,
        uint256 amountIn,
        uint256 front,
        uint256 slipBps,
        bool frontZero
    ) public {
        IPoolRouterPool pool = _pool(true, tokenA, tokenB, _fee(fee), 1e27, 4e27);
        SwapAdd memory w;
        w.lp = LiquidityPool(address(pool));
        (w.r0, w.r1) = _reserves(pool);
        w.supply = pool.totalSupply();
        w.before = _value(SEARCHER, pool, w.r0, w.r1) + _value(VICTIM, pool, w.r0, w.r1);

        amountIn = amountIn.bound(1e9, w.r0);
        (,, uint256 quoted) = liquidityRouter.quoteSwapAndAdd(w.lp, pool.token0(), amountIn);
        w.minShares = (quoted * (10_000 - slipBps.bound(0, 3_000))) / 10_000;
        prVm.assume(w.minShares > 0);

        (w.frontIn, w.backIn) = frontZero ? (pool.token0(), pool.token1()) : (pool.token1(), pool.token0());
        front = front.bound(1, (frontZero ? w.r0 : w.r1) * 3);
        prVm.assume(pool.getAmountOut(front, w.frontIn) > 0);
        prVm.prank(SEARCHER);
        w.bought = pool.swapExactIn(w.frontIn, front, 1, SEARCHER);

        address t0 = pool.token0();
        prVm.prank(VICTIM);
        try liquidityRouter.swapAndAdd(w.lp, t0, amountIn, w.minShares, VICTIM, block.timestamp) returns (
            uint256, uint256 shares
        ) {
            require(shares >= w.minShares, "swapAndAdd minted below the minimum");
        } catch {}

        if (pool.getAmountOut(w.bought, w.backIn) > 0) {
            prVm.prank(SEARCHER);
            pool.swapExactIn(w.backIn, w.bought, 1, SEARCHER);
        }
        require(
            _value(SEARCHER, pool, w.r0, w.r1) + _value(VICTIM, pool, w.r0, w.r1) <= w.before,
            "searcher and victim together left with more than they put in"
        );
        require(_reservesPerShareKept(pool, w.r0, w.r1, w.supply), "providers lost to the sandwich");
        _routersEmpty();
    }

    // ── donations and the first depositor ───────────────────────────────────

    struct Inflation {
        uint256 s0;
        uint256 s1;
        uint256 before;
        uint256 shares;
    }

    /**
     * The first-depositor inflation attack: seed the smallest pool possible, burn down to one share, donate to make a
     * share expensive, wait for a victim's deposit to round down, then take everything out. The locked minimum makes
     * it cost far more than it can take: the searcher never ends ahead, and a victim who deposits gets shares.
     */
    // Catches: losing the locked minimum (or rounding a later deposit to the first depositor's gain) so the share-inflation attack pays; no test runs the attack on either pool version.
    function testFuzz_the_first_depositor_cannot_profit_from_an_inflated_share(
        bool v2,
        uint256 seed,
        uint256 donation,
        uint256 victimIn,
        bool viaRouter,
        bool settle
    ) public {
        Inflation memory f;
        f.s0 = seed.bound(1_001, 1e9);
        f.s1 = f.s0; // a 1:1 price keeps the arithmetic of the attack exact
        IPoolRouterPool pool = _pool(v2, tokenA, tokenB, 30, 0, 0);
        MockERC20 t0 = _t0(pool);
        MockERC20 t1 = _t1(pool);
        f.before = t0.balanceOf(SEARCHER) + t1.balanceOf(SEARCHER);

        prVm.startPrank(SEARCHER);
        f.shares = pool.mint(SEARCHER, f.s0, f.s1);
        if (f.shares > 1) pool.burn(SEARCHER, f.shares - 1);
        f.shares = pool.balanceOf(SEARCHER);

        // Donate at the pool's ratio so the price stays 1:1, then make the reserves count it.
        donation = donation.bound(1, 1e30);
        t0.transfer(address(pool), donation);
        t1.transfer(address(pool), donation);
        if (settle) {
            if (v2) LiquidityPool(address(pool)).sync();
            else pool.mint(SEARCHER, 1, 1); // v1 has no sync: a one-unit add settles the reserves
        }
        prVm.stopPrank();

        (uint256 r0, uint256 r1) = _reserves(pool);
        victimIn = victimIn.bound(1, 1e30);
        uint256 victimShares;
        prVm.startPrank(VICTIM);
        if (v2 && viaRouter) {
            try liquidityRouter.addLiquidity(
                LiquidityPool(address(pool)), victimIn, victimIn, 0, 0, 1, VICTIM, block.timestamp
            ) returns (
                uint256, uint256, uint256 minted
            ) {
                victimShares = minted;
            } catch {}
        } else {
            uint256 v1In = r0 == 0 ? victimIn : (victimIn * r1) / r0;
            if (v1In > 0) {
                try pool.mint(VICTIM, victimIn, v1In) returns (uint256 minted) {
                    victimShares = minted;
                } catch {}
            }
        }
        prVm.stopPrank();
        require(victimShares == pool.balanceOf(VICTIM), "the victim holds other than it was minted");

        uint256 mine = pool.balanceOf(SEARCHER);
        if (mine > 0) {
            prVm.prank(SEARCHER);
            try pool.burn(SEARCHER, mine) {} catch {}
        }
        require(t0.balanceOf(SEARCHER) + t1.balanceOf(SEARCHER) <= f.before, "the inflation attack paid the searcher");
    }

    // ── multi-hop paths ─────────────────────────────────────────────────────

    function _swap(
        address[] memory path,
        address[] memory pools,
        uint256 amount,
        uint256 limit,
        uint256[] memory mins,
        address to
    ) internal view returns (SovereignRouterV2.Swap memory) {
        return SovereignRouterV2.Swap({
            path: path,
            pools: pools,
            amount: amount,
            limit: limit,
            minOutPerHop: mins,
            to: to,
            deadline: block.timestamp + 1,
            pull: SovereignRouterV2.Pull.Allowance,
            unwrapOut: false
        });
    }

    function _routersEmpty() internal view {
        MockERC20[3] memory ts = [tokenA, tokenB, tokenC];
        address[3] memory routers = [address(routerV1), address(routerV2), address(liquidityRouter)];
        for (uint256 i = 0; i < 3; i++) {
            for (uint256 t = 0; t < 3; t++) {
                require(ts[t].balanceOf(routers[i]) == 0, "a router kept tokens");
            }
        }
    }

    /// Three pools priced consistently (A:B 1:2, B:C 1:3, A:C 1:6), and the cycle A -> B -> C -> A or its reverse.
    function _cycle(uint256 versions, uint256 fees, bool reverse)
        internal
        returns (address[] memory path, address[] memory pools)
    {
        uint256 base = 1e27;
        address ab = address(_pool(versions & 1 == 1, tokenA, tokenB, _fee(fees % 1001), base, 2 * base));
        address bc = address(_pool(versions & 2 == 2, tokenB, tokenC, _fee((fees >> 16) % 1001), 2 * base, 6 * base));
        address ca = address(_pool(versions & 4 == 4, tokenC, tokenA, _fee((fees >> 32) % 1001), 6 * base, base));
        path = new address[](4);
        pools = new address[](3);
        if (!reverse) {
            (path[0], path[1], path[2], path[3]) = (address(tokenA), address(tokenB), address(tokenC), address(tokenA));
            (pools[0], pools[1], pools[2]) = (ab, bc, ca);
        } else {
            (path[0], path[1], path[2], path[3]) = (address(tokenA), address(tokenC), address(tokenB), address(tokenA));
            (pools[0], pools[1], pools[2]) = (ca, bc, ab);
        }
    }

    /// A cycle through consistently priced pools, either way and on any mix of versions and fees, never profits.
    // Catches: a router or pool quoting or paying a profit around a cycle of consistently priced pools (free money from rounding or a hop paid from the wrong amount); no Forge test runs a multi-hop path.
    function testFuzz_a_cycle_through_consistent_pools_never_profits(
        uint256 amountIn,
        uint256 versions,
        uint256 fees,
        bool reverse
    ) public {
        (address[] memory path, address[] memory pools) = _cycle(versions, fees, reverse);
        amountIn = amountIn.bound(1, 1e28);
        uint256[] memory quote = routerV2.quoteExactIn(path, pools, amountIn);
        prVm.assume(quote[0] > 0 && quote[1] > 0 && quote[2] > 0);
        require(quote[2] <= amountIn, "a consistent cycle quoted a profit");

        uint256 before = tokenA.balanceOf(SEARCHER);
        prVm.prank(SEARCHER);
        uint256 got = routerV2.exactIn(_swap(path, pools, amountIn, 1, quote, SEARCHER));
        require(got == quote[2], "the cycle paid other than its quote");
        require(tokenA.balanceOf(SEARCHER) <= before, "a cycle through consistent pools came back larger");
        require(
            tokenB.balanceOf(SEARCHER) == FUNDS && tokenC.balanceOf(SEARCHER) == FUNDS, "a cycle left tokens behind"
        );
        _routersEmpty();
    }

    /// The same pool twice on one path (A to B and straight back through it) is refused or gains nothing.
    // Catches: SovereignRouterV2 crediting a pool's own output as the next hop's input when one pool appears twice on a path; _checkPath checks only that the tokens match.
    function testFuzz_a_path_through_the_same_pool_twice_gains_nothing(bool v2, uint256 fee, uint256 amountIn) public {
        IPoolRouterPool pool = _pool(v2, tokenA, tokenB, _fee(fee), 1e27, 3e27);
        address[] memory path = new address[](3);
        (path[0], path[1], path[2]) = (address(tokenA), address(tokenB), address(tokenA));
        address[] memory pools = new address[](2);
        (pools[0], pools[1]) = (address(pool), address(pool));
        amountIn = amountIn.bound(1, 1e28);
        uint256[] memory mins = new uint256[](2);
        (uint256 r0, uint256 r1) = _reserves(pool);
        uint256 supply = pool.totalSupply();
        uint256 a = tokenA.balanceOf(SEARCHER);
        uint256 b = tokenB.balanceOf(SEARCHER);
        prVm.prank(SEARCHER);
        try routerV2.exactIn(_swap(path, pools, amountIn, 1, mins, SEARCHER)) {} catch {}
        require(tokenA.balanceOf(SEARCHER) <= a && tokenB.balanceOf(SEARCHER) <= b, "a repeated pool paid a profit");
        require(_reservesPerShareKept(pool, r0, r1, supply), "a repeated pool cost the providers");
        _routersEmpty();
    }

    /// The path A -> B -> C through ab then bc.
    function _abc(IPoolRouterPool ab, IPoolRouterPool bc)
        internal
        view
        returns (address[] memory path, address[] memory pools)
    {
        path = new address[](3);
        (path[0], path[1], path[2]) = (address(tokenA), address(tokenB), address(tokenC));
        pools = new address[](2);
        (pools[0], pools[1]) = (address(ab), address(bc));
    }

    function _reservesHash(IPoolRouterPool x, IPoolRouterPool y) internal view returns (bytes32) {
        (uint256 x0, uint256 x1) = _reserves(x);
        (uint256 y0, uint256 y1) = _reserves(y);
        return keccak256(abi.encode(x0, x1, y0, y1));
    }

    /// A hop below its own minimum reverts the whole path, and nothing moves.
    // Catches: a per-hop minimum that is not enforced, or a path that half settles when a later hop fails; no Forge test covers HopBelowMin.
    function testFuzz_a_hop_below_its_minimum_reverts_the_whole_path(uint256 amountIn, uint256 hop, uint256 versions)
        public
    {
        IPoolRouterPool ab = _pool(versions & 1 == 1, tokenA, tokenB, 30, 1e27, 2e27);
        IPoolRouterPool bc = _pool(versions & 2 == 2, tokenB, tokenC, 100, 2e27, 5e26);
        (address[] memory path, address[] memory pools) = _abc(ab, bc);
        amountIn = amountIn.bound(1e6, 1e28);
        uint256[] memory mins = routerV2.quoteExactIn(path, pools, amountIn);
        prVm.assume(mins[1] > 0);
        hop = hop % 2;
        mins[hop] += 1;
        uint256 a = tokenA.balanceOf(SEARCHER);
        bytes32 reservesBefore = _reservesHash(ab, bc);
        prVm.expectRevert(abi.encodeWithSelector(SovereignRouterV2.HopBelowMin.selector, hop));
        prVm.prank(SEARCHER);
        routerV2.exactIn(_swap(path, pools, amountIn, 1, mins, SEARCHER));
        require(tokenA.balanceOf(SEARCHER) == a, "a refused path took the input");
        require(_reservesHash(ab, bc) == reservesBefore, "a refused path moved a pool");
    }

    /// Exact output over a path: one unit under the cost is refused; at the cost, exactly the output arrives.
    // Catches: exactOut charging above the person's limit or delivering other than the asked output over two hops of either pool version; no Forge test covers ExcessiveInput.
    function testFuzz_exact_output_over_a_path_pays_its_quote_and_never_above_the_limit(
        uint256 amountOut,
        uint256 versions,
        uint256 fees
    ) public {
        IPoolRouterPool ab = _pool(versions & 1 == 1, tokenA, tokenB, _fee(fees % 1001), 1e27, 2e27);
        IPoolRouterPool bc = _pool(versions & 2 == 2, tokenB, tokenC, _fee((fees >> 16) % 1001), 2e27, 5e26);
        address[] memory path = new address[](3);
        (path[0], path[1], path[2]) = (address(tokenA), address(tokenB), address(tokenC));
        address[] memory pools = new address[](2);
        (pools[0], pools[1]) = (address(ab), address(bc));
        amountOut = amountOut.bound(1, 4e26);
        uint256 cost;
        try routerV2.quoteExactOut(path, pools, amountOut) returns (uint256[] memory ins) {
            cost = ins[0];
        } catch {
            return;
        }
        prVm.assume(cost > 1 && cost < FUNDS);

        prVm.expectRevert(SovereignRouterV2.ExcessiveInput.selector);
        prVm.prank(SEARCHER);
        routerV2.exactOut(_swap(path, pools, amountOut, cost - 1, new uint256[](0), SEARCHER));

        uint256 a = tokenA.balanceOf(SEARCHER);
        uint256 c = tokenC.balanceOf(SEARCHER);
        prVm.prank(SEARCHER);
        uint256 paid = routerV2.exactOut(_swap(path, pools, amountOut, cost, new uint256[](0), SEARCHER));
        require(paid == cost && a - tokenA.balanceOf(SEARCHER) == cost, "exactOut charged other than its quote");
        require(tokenC.balanceOf(SEARCHER) - c == amountOut, "exactOut delivered other than asked");
        require(tokenB.balanceOf(SEARCHER) == FUNDS, "exactOut left the middle token behind");
        _routersEmpty();
    }

    // ── re-entry through a token's callback ─────────────────────────────────

    /**
     * A hook token in a LiquidityPool (AMM-9) calls back into the pool from inside each transfer the pool makes or pulls: a swap
     * either way, an add, a remove or a skim. Every re-entry (swap, swapExactIn, mint, burn, skim, sync) is refused,
     * the outer call still settles, and the reserves equal the balances after it.
     */
    // Catches: a missing lock on any LiquidityPool entry, which a hook token turns into a reentrant drain; Liquidity.t.sol re-enters only sync from one transferFrom.
    function testFuzz_a_callback_token_cannot_reenter_the_liquidity_pool(uint256 outer, uint256 inner, uint256 amount)
        public
    {
        PoolRouterHookToken hook = new PoolRouterHookToken();
        LiquidityPool pool = LiquidityPool(v2Factory.createPool(address(hook), address(tokenA), 30));
        hook.mint(LP, 1e27);
        hook.mint(SEARCHER, 1e27);
        prVm.startPrank(LP);
        hook.approve(address(pool), type(uint256).max);
        tokenA.approve(address(pool), type(uint256).max);
        prVm.stopPrank();
        prVm.startPrank(SEARCHER);
        hook.approve(address(pool), type(uint256).max);
        tokenA.approve(address(pool), type(uint256).max);
        prVm.stopPrank();
        bool hookIs0 = pool.token0() == address(hook);
        (uint256 a0, uint256 a1) = hookIs0 ? (uint256(1e24), uint256(3e24)) : (uint256(3e24), uint256(1e24));
        prVm.prank(LP);
        pool.mint(LP, a0, a1);
        prVm.prank(SEARCHER);
        pool.mint(SEARCHER, a0 / 10, a1 / 10);

        bytes[6] memory reentries = [
            abi.encodeCall(LiquidityPool.swap, (hookIs0 ? 0 : 1, hookIs0 ? 1 : 0, SEARCHER)),
            abi.encodeCall(LiquidityPool.swapExactIn, (address(hook), 1e18, 1, SEARCHER)),
            abi.encodeCall(LiquidityPool.mint, (SEARCHER, 1e18, 1e18)),
            abi.encodeCall(LiquidityPool.burn, (SEARCHER, 1)),
            abi.encodeCall(LiquidityPool.skim, (SEARCHER)),
            abi.encodeCall(LiquidityPool.sync, ())
        ];
        hook.arm(address(pool), reentries[inner % 6]);

        amount = amount.bound(1e6, 1e23);
        uint256 op = outer % 5;
        if (op == 3) hook.mint(address(pool), amount); // a donation of the hook token for skim to pay out
        prVm.startPrank(SEARCHER);
        if (op == 0) pool.swapExactIn(address(hook), amount, 1, SEARCHER); // pulls the hook token
        else if (op == 1) pool.swapExactIn(address(tokenA), amount, 1, SEARCHER); // pays out the hook token
        else if (op == 2) pool.mint(SEARCHER, amount, amount); // pulls the hook token
        else if (op == 3) pool.skim(SEARCHER); // pays out the hook token
        else pool.burn(SEARCHER, amount.bound(1, pool.balanceOf(SEARCHER))); // pays out the hook token
        prVm.stopPrank();

        require(hook.attempted(), "the hook never fired");
        require(!hook.reentered(), "a callback re-entered the pool");
        (uint112 r0, uint112 r1,) = pool.getReserves();
        uint256 b0 = IPoolRouterPool(address(pool)).token0() == address(hook)
            ? hook.balanceOf(address(pool))
            : tokenA.balanceOf(address(pool));
        uint256 b1 = IPoolRouterPool(address(pool)).token1() == address(hook)
            ? hook.balanceOf(address(pool))
            : tokenA.balanceOf(address(pool));
        require(r0 == b0 && r1 == b1, "reserves differ from balances after a callback");
    }
}
