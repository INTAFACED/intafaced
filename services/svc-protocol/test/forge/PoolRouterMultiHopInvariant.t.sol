// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolFactory} from "../../contracts/amm/PoolFactory.sol";
import {LiquidityFactory} from "../../contracts/liquidity/LiquidityFactory.sol";
import {LiquidityPool} from "../../contracts/liquidity/LiquidityPool.sol";
import {LiquidityRouter} from "../../contracts/liquidity/LiquidityRouter.sol";
import {SovereignPermit} from "../../contracts/permit/SovereignPermit.sol";
import {SovereignRouterV2} from "../../contracts/router/SovereignRouterV2.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";
import {TestWrappedNative} from "../../contracts/test/TestWrappedNative.sol";
import {PoolRouterFuzzSelector, PoolRouterMath, prVm} from "./PoolRouterAttackKit.sol";
import {IPoolRouterPool} from "./PoolRouterSoloAttackerInvariant.t.sol";

interface IPoolRouterToken {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/**
 * Many people at once on a small graph of pools (v1 and v2, three tokens, one of them wrapped native), trading
 * through SovereignRouterV2 over every path of one to three hops, with native in and native out, while providers add
 * and remove and anyone donates, skims or syncs. Each broken rule is recorded, never reverted on.
 */
contract PoolRouterMultiHopCrowd {
    using PoolRouterMath for uint256;

    struct PoolInfo {
        address pool;
        bool v2;
    }

    struct Route {
        address[] path;
        address[] pools;
    }

    SovereignRouterV2 public immutable router;
    LiquidityRouter public immutable liquidityRouter;
    TestWrappedNative public immutable wrapped;
    PoolInfo[] internal _pools;
    Route[] internal _routes;
    address[] public actors;

    string public reservesBroken;
    string public perShareBroken;
    string public kBroken;
    string public quoteBroken;

    uint256 public exactInCalls;
    uint256 public exactOutCalls;
    uint256 public nativeCalls;

    constructor(SovereignRouterV2 router_, LiquidityRouter liquidityRouter_, TestWrappedNative wrapped_) {
        router = router_;
        liquidityRouter = liquidityRouter_;
        wrapped = wrapped_;
    }

    function addPool(address pool, bool v2) external {
        _pools.push(PoolInfo(pool, v2));
    }

    function addActor(address who) external {
        actors.push(who);
    }

    function poolCount() external view returns (uint256) {
        return _pools.length;
    }

    function poolAt(uint256 i) external view returns (address, bool) {
        return (_pools[i].pool, _pools[i].v2);
    }

    function routeCount() external view returns (uint256) {
        return _routes.length;
    }

    /// Every path of one to three hops that uses no pool twice, from every token.
    function buildRoutes(address[] calldata tokens) external {
        for (uint256 t = 0; t < tokens.length; t++) {
            address[] memory path = new address[](1);
            path[0] = tokens[t];
            _extend(path, new address[](0));
        }
    }

    function _extend(address[] memory path, address[] memory used) private {
        if (used.length == 3) return;
        address from = path[path.length - 1];
        for (uint256 i = 0; i < _pools.length; i++) {
            IPoolRouterPool p = IPoolRouterPool(_pools[i].pool);
            if (_contains(used, address(p))) continue;
            address to;
            if (p.token0() == from) to = p.token1();
            else if (p.token1() == from) to = p.token0();
            else continue;
            address[] memory nextPath = new address[](path.length + 1);
            address[] memory nextUsed = new address[](used.length + 1);
            for (uint256 j = 0; j < path.length; j++) {
                nextPath[j] = path[j];
            }
            for (uint256 j = 0; j < used.length; j++) {
                nextUsed[j] = used[j];
            }
            nextPath[path.length] = to;
            nextUsed[used.length] = address(p);
            _routes.push(Route(nextPath, nextUsed));
            _extend(nextPath, nextUsed);
        }
    }

    function _contains(address[] memory xs, address x) private pure returns (bool) {
        for (uint256 i = 0; i < xs.length; i++) {
            if (xs[i] == x) return true;
        }
        return false;
    }

    // ── bookkeeping ─────────────────────────────────────────────────────────

    struct Snap {
        uint256 r0;
        uint256 r1;
        uint256 supply;
    }

    function _snapAll() private view returns (Snap[] memory s) {
        s = new Snap[](_pools.length);
        for (uint256 i = 0; i < _pools.length; i++) {
            IPoolRouterPool p = IPoolRouterPool(_pools[i].pool);
            (uint112 r0, uint112 r1,) = p.getReserves();
            s[i] = Snap(r0, r1, p.totalSupply());
        }
    }

    /// After a call: the pools it settled hold reserves equal to balances, k fell on no swapped pool, and no pool's
    /// reserves per share fell.
    function _after(Snap[] memory was, address[] memory settled, bool swapped) private {
        for (uint256 i = 0; i < _pools.length; i++) {
            IPoolRouterPool p = IPoolRouterPool(_pools[i].pool);
            (uint112 r0, uint112 r1,) = p.getReserves();
            uint256 b0 = IPoolRouterToken(p.token0()).balanceOf(address(p));
            uint256 b1 = IPoolRouterToken(p.token1()).balanceOf(address(p));
            if (r0 > b0 || r1 > b1) reservesBroken = "a reserve above the balance";
            if (_contains(settled, address(p)) && (r0 != b0 || r1 != b1)) {
                reservesBroken = "a settled pool's reserves differ from its balances";
            }
            if (!PoolRouterMath.perShareNotBelow(r0, r1, p.totalSupply(), was[i].r0, was[i].r1, was[i].supply)) {
                perShareBroken = "a pool's reserves per share fell";
            }
            if (swapped && !PoolRouterMath.kNotBelow(r0, r1, was[i].r0, was[i].r1)) kBroken = "k fell on a swap";
        }
    }

    function _actor(uint256 seed) private view returns (address) {
        return actors[seed % actors.length];
    }

    function _balance(address token, address who) private view returns (uint256) {
        return IPoolRouterToken(token).balanceOf(who);
    }

    function _pendingAlong(address[] memory pools) private view returns (bool any) {
        for (uint256 i = 0; i < pools.length; i++) {
            IPoolRouterPool p = IPoolRouterPool(pools[i]);
            (uint112 r0, uint112 r1,) = p.getReserves();
            if (_balance(p.token0(), address(p)) != r0 || _balance(p.token1(), address(p)) != r1) return true;
        }
    }

    // ── trading through the router ──────────────────────────────────────────

    struct Trade {
        Route r;
        address who;
        address tokenIn;
        address tokenOut;
        bool nativeIn;
        bool unwrapOut;
    }

    function _trade(uint256 actorSeed, uint256 routeSeed, uint256 mode) private view returns (Trade memory t) {
        t.r = _routes[routeSeed % _routes.length];
        t.who = _actor(actorSeed);
        t.tokenIn = t.r.path[0];
        t.tokenOut = t.r.path[t.r.path.length - 1];
        t.nativeIn = t.tokenIn == address(wrapped) && mode % 3 == 1;
        t.unwrapOut = t.tokenOut == address(wrapped) && !t.nativeIn && mode % 2 == 0;
    }

    function _inHeld(Trade memory t) private view returns (uint256) {
        return t.nativeIn ? t.who.balance : _balance(t.tokenIn, t.who);
    }

    function _outHeld(Trade memory t) private view returns (uint256) {
        return t.unwrapOut ? t.who.balance : _balance(t.tokenOut, t.who);
    }

    function exactIn(uint256 actorSeed, uint256 routeSeed, uint256 amount, uint256 mode) external {
        Trade memory t = _trade(actorSeed, routeSeed, mode);
        uint256 have = _inHeld(t);
        if (have == 0) return;
        amount = amount.bound(1, have);
        uint256[] memory quote = router.quoteExactIn(t.r.path, t.r.pools, amount);
        for (uint256 i = 0; i < quote.length; i++) {
            if (quote[i] == 0) return;
        }
        uint256 expected = quote[quote.length - 1];

        bool pending = _pendingAlong(t.r.pools);
        uint256 inBefore = _inHeld(t);
        uint256 outBefore = _outHeld(t);
        Snap[] memory was = _snapAll();
        prVm.prank(t.who);
        uint256 got = router.exactIn{value: t.nativeIn ? amount : 0}(_args(t, amount, expected, quote));
        // A cycle back to the same token: what arrived is net of what was paid.
        bool cycle = t.tokenIn == t.tokenOut && !t.nativeIn && !t.unwrapOut;
        uint256 arrived = cycle ? _outHeld(t) + amount - outBefore : _outHeld(t) - outBefore;
        // A donation waiting in a pool on the path is paid to this swap too, so only a clean path matches exactly.
        if (got < expected || (!pending && got != expected)) quoteBroken = "exactIn paid other than its quote";
        if (arrived != got) quoteBroken = "exactIn's recipient got other than it returned";
        if (!cycle && inBefore - _inHeld(t) != amount) quoteBroken = "exactIn took other than the amount in";
        exactInCalls++;
        if (t.nativeIn || t.unwrapOut) nativeCalls++;
        _after(was, t.r.pools, true);
    }

    function exactOut(uint256 actorSeed, uint256 routeSeed, uint256 amountOut, uint256 mode) external {
        Trade memory t = _trade(actorSeed, routeSeed, mode);
        if (t.tokenIn == t.tokenOut) return; // a cycle's output is netted against its input; exactIn covers cycles
        amountOut = amountOut.bound(1, _lastReserveOut(t) / 3 + 1);
        uint256 cost;
        try router.quoteExactOut(t.r.path, t.r.pools, amountOut) returns (uint256[] memory ins) {
            cost = ins[0];
        } catch {
            return; // a hop cannot supply what the next one needs
        }
        uint256 have = _inHeld(t);
        if (cost == 0 || cost > have) return;
        // A native payer sends a little more than the cost and must get the rest back in the same call.
        uint256 limit = t.nativeIn ? (cost + (mode % 1000)).bound(cost, have) : cost;

        uint256 inBefore = _inHeld(t);
        uint256 outBefore = _outHeld(t);
        Snap[] memory was = _snapAll();
        prVm.prank(t.who);
        uint256 paid = router.exactOut{value: t.nativeIn ? limit : 0}(_args(t, amountOut, limit, new uint256[](0)));
        if (paid != cost) quoteBroken = "exactOut charged other than its quote";
        if (inBefore - _inHeld(t) != paid) quoteBroken = "exactOut took other than it charged";
        if (_outHeld(t) - outBefore != amountOut) quoteBroken = "exactOut delivered other than asked";
        exactOutCalls++;
        if (t.nativeIn || t.unwrapOut) nativeCalls++;
        _after(was, t.r.pools, true);
    }

    function _lastReserveOut(Trade memory t) private view returns (uint256) {
        IPoolRouterPool last = IPoolRouterPool(t.r.pools[t.r.pools.length - 1]);
        (uint112 r0, uint112 r1,) = last.getReserves();
        return t.tokenOut == last.token0() ? r0 : r1;
    }

    function _args(Trade memory t, uint256 amount, uint256 limit, uint256[] memory mins)
        private
        view
        returns (SovereignRouterV2.Swap memory)
    {
        return SovereignRouterV2.Swap({
            path: t.r.path,
            pools: t.r.pools,
            amount: amount,
            limit: limit,
            minOutPerHop: mins,
            to: t.who,
            deadline: block.timestamp + 1,
            pull: t.nativeIn ? SovereignRouterV2.Pull.Native : SovereignRouterV2.Pull.Allowance,
            unwrapOut: t.unwrapOut
        });
    }

    // ── providers ───────────────────────────────────────────────────────────

    function add(uint256 actorSeed, uint256 poolSeed, uint256 amount0, uint256 amount1) external {
        PoolInfo memory info = _pools[poolSeed % _pools.length];
        IPoolRouterPool p = IPoolRouterPool(info.pool);
        address who = _actor(actorSeed);
        uint256 h0 = _balance(p.token0(), who);
        uint256 h1 = _balance(p.token1(), who);
        if (h0 == 0 || h1 == 0) return;
        amount0 = amount0.bound(1, h0);
        amount1 = amount1.bound(1, h1);
        Snap[] memory was = _snapAll();
        prVm.prank(who);
        if (info.v2) {
            liquidityRouter.addLiquidity(LiquidityPool(info.pool), amount0, amount1, 0, 0, 1, who, block.timestamp);
        } else {
            p.mint(who, amount0, amount1);
        }
        _after(was, _one(info.pool), false);
    }

    function remove(uint256 actorSeed, uint256 poolSeed, uint256 part) external {
        PoolInfo memory info = _pools[poolSeed % _pools.length];
        IPoolRouterPool p = IPoolRouterPool(info.pool);
        address who = _actor(actorSeed);
        uint256 shares = p.balanceOf(who);
        if (shares == 0) return;
        part = part.bound(1, shares);
        Snap[] memory was = _snapAll();
        prVm.prank(who);
        if (info.v2) liquidityRouter.removeLiquidity(LiquidityPool(info.pool), part, 0, 0, who, block.timestamp);
        else p.burn(who, part);
        _after(was, _one(info.pool), false);
    }

    function donate(uint256 actorSeed, uint256 poolSeed, bool zero, uint256 amount) external {
        IPoolRouterPool p = IPoolRouterPool(_pools[poolSeed % _pools.length].pool);
        address who = _actor(actorSeed);
        address token = zero ? p.token0() : p.token1();
        uint256 have = _balance(token, who);
        if (have == 0) return;
        amount = amount.bound(1, have / 10 + 1);
        Snap[] memory was = _snapAll();
        prVm.prank(who);
        IPoolRouterToken(token).transfer(address(p), amount);
        _after(was, new address[](0), false);
    }

    function skimOrSync(uint256 actorSeed, uint256 poolSeed, bool doSkim) external {
        PoolInfo memory info = _pools[poolSeed % _pools.length];
        if (!info.v2) return;
        Snap[] memory was = _snapAll();
        if (doSkim) LiquidityPool(info.pool).skim(_actor(actorSeed));
        else LiquidityPool(info.pool).sync();
        _after(was, _one(info.pool), false);
    }

    function _one(address pool) private pure returns (address[] memory xs) {
        xs = new address[](1);
        xs[0] = pool;
    }
}

/**
 * The crowd's invariants (Nino's point 7 attack tests): whatever order trades, adds, removes and donations come in,
 *
 *   · SovereignRouterV2 pays exactly its quote on every path (exact input) and charges exactly its quote for exactly
 *     the output asked (exact output), returning unused native in the same call
 *   · it and the liquidity router hold no token and no native after any call, and every token is conserved
 *   · every pool's reserves equal its balances once settled, never exceed them, and never fall per share; k never
 *     falls on a swap
 */
/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 50
contract PoolRouterMultiHopInvariantTest {
    uint256 internal constant START = 10_000_000e18;
    uint256 internal constant ACTORS = 5;

    MockERC20 internal tokenA;
    MockERC20 internal tokenB;
    TestWrappedNative internal wrapped;
    SovereignRouterV2 internal router;
    LiquidityRouter internal liquidityRouter;
    PoolRouterMultiHopCrowd internal crowd;

    uint256[] internal r0Open;
    uint256[] internal r1Open;
    uint256[] internal supplyOpen;

    function setUp() public {
        tokenA = new MockERC20();
        tokenB = new MockERC20();
        wrapped = new TestWrappedNative();
        router = new SovereignRouterV2(address(wrapped), address(new SovereignPermit()));
        LiquidityFactory factory = new LiquidityFactory();
        liquidityRouter = new LiquidityRouter(factory);
        PoolFactory v1Factory = new PoolFactory();
        crowd = new PoolRouterMultiHopCrowd(router, liquidityRouter, wrapped);

        for (uint256 i = 0; i < ACTORS; i++) {
            address who = address(uint160(0xC0DE00 + i));
            crowd.addActor(who);
            tokenA.mint(who, START);
            tokenB.mint(who, START);
            prVm.deal(who, 2 * START);
            prVm.startPrank(who);
            wrapped.deposit{value: START}();
            prVm.stopPrank();
        }

        // Pools at different prices and fees, so paths disagree and arbitrage exists.
        address[4] memory pools = [
            factory.createPool(address(tokenA), address(tokenB), 30),
            factory.createPool(address(tokenB), address(wrapped), 5),
            v1Factory.createPool(address(tokenA), address(wrapped), 100),
            v1Factory.createPool(address(tokenA), address(tokenB), 0)
        ];
        _approveAll(pools);
        _seed(pools[0], true, address(tokenA), 1_000_000e18, 2_000_000e18);
        _seed(pools[1], true, address(tokenB), 3_000_000e18, 1_000_000e18);
        _seed(pools[2], false, address(tokenA), 2_000_000e18, 1_000_000e18);
        _seed(pools[3], false, address(tokenA), 500_000e18, 900_000e18);

        address[] memory tokens = new address[](3);
        (tokens[0], tokens[1], tokens[2]) = (address(tokenA), address(tokenB), address(wrapped));
        crowd.buildRoutes(tokens);
        require(crowd.routeCount() > 20, "route graph too small");

        for (uint256 i = 0; i < crowd.poolCount(); i++) {
            (address p,) = crowd.poolAt(i);
            (uint112 r0, uint112 r1,) = IPoolRouterPool(p).getReserves();
            r0Open.push(r0);
            r1Open.push(r1);
            supplyOpen.push(IPoolRouterPool(p).totalSupply());
        }
    }

    /// The first actor seeds each pool: `ax` of token x and `ay` of the other.
    function _seed(address pool, bool v2, address x, uint256 ax, uint256 ay) internal {
        crowd.addPool(pool, v2);
        address seeder = crowd.actors(0);
        (uint256 a0, uint256 a1) = IPoolRouterPool(pool).token0() == x ? (ax, ay) : (ay, ax);
        prVm.prank(seeder);
        IPoolRouterPool(pool).mint(seeder, a0, a1);
    }

    /// Every actor approves both routers and every pool for every token, and the liquidity router for its shares.
    function _approveAll(address[4] memory pools) internal {
        address[3] memory tokens = [address(tokenA), address(tokenB), address(wrapped)];
        for (uint256 i = 0; i < ACTORS; i++) {
            prVm.startPrank(crowd.actors(i));
            for (uint256 t = 0; t < 3; t++) {
                IPoolRouterToken(tokens[t]).approve(address(router), type(uint256).max);
                IPoolRouterToken(tokens[t]).approve(address(liquidityRouter), type(uint256).max);
                for (uint256 p = 0; p < 4; p++) {
                    IPoolRouterToken(tokens[t]).approve(pools[p], type(uint256).max);
                }
            }
            LiquidityPool(pools[0]).approve(address(liquidityRouter), type(uint256).max);
            LiquidityPool(pools[1]).approve(address(liquidityRouter), type(uint256).max);
            prVm.stopPrank();
        }
    }

    function targetContracts() public view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(crowd);
    }

    /// One fixed caller: the crowd picks who acts, and a fuzzed caller must never be one of its people.
    function targetSenders() public pure returns (address[] memory senders) {
        senders = new address[](1);
        senders[0] = address(0x5E4D);
    }

    function targetSelectors() public view returns (PoolRouterFuzzSelector[] memory out) {
        bytes4[] memory s = new bytes4[](7);
        s[0] = PoolRouterMultiHopCrowd.exactIn.selector;
        s[1] = PoolRouterMultiHopCrowd.exactOut.selector;
        s[2] = PoolRouterMultiHopCrowd.add.selector;
        s[3] = PoolRouterMultiHopCrowd.remove.selector;
        s[4] = PoolRouterMultiHopCrowd.donate.selector;
        s[5] = PoolRouterMultiHopCrowd.skimOrSync.selector;
        s[6] = PoolRouterMultiHopCrowd.exactIn.selector;
        out = new PoolRouterFuzzSelector[](1);
        out[0] = PoolRouterFuzzSelector(address(crowd), s);
    }

    // Catches: SovereignRouterV2 paying other than its quote on a path of up to three v1 and v2 pools, charging other than its exact-output quote, or keeping a native payer's change; no other Forge test drives this router.
    function invariant_the_router_pays_exactly_its_quotes_on_every_path() public view {
        require(bytes(crowd.quoteBroken()).length == 0, crowd.quoteBroken());
    }

    // Catches: tokens or native left in a router, or wrapped native left unbacked, after many multi-hop trades with native in and out; only the TypeScript quote tests touch these paths.
    function invariant_routers_hold_nothing_and_every_token_is_conserved() public view {
        address[2] memory routers = [address(router), address(liquidityRouter)];
        for (uint256 i = 0; i < 2; i++) {
            require(tokenA.balanceOf(routers[i]) == 0, "a router kept token A");
            require(tokenB.balanceOf(routers[i]) == 0, "a router kept token B");
            require(wrapped.balanceOf(routers[i]) == 0, "a router kept wrapped native");
            require(routers[i].balance == 0, "a router kept native");
        }
        uint256 sumA;
        uint256 sumB;
        uint256 sumW;
        for (uint256 i = 0; i < ACTORS; i++) {
            address who = crowd.actors(i);
            sumA += tokenA.balanceOf(who);
            sumB += tokenB.balanceOf(who);
            sumW += wrapped.balanceOf(who);
        }
        for (uint256 i = 0; i < crowd.poolCount(); i++) {
            (address p,) = crowd.poolAt(i);
            sumA += tokenA.balanceOf(p);
            sumB += tokenB.balanceOf(p);
            sumW += wrapped.balanceOf(p);
        }
        require(sumA == tokenA.totalSupply(), "token A not conserved");
        require(sumB == tokenB.totalSupply(), "token B not conserved");
        // Native in and out is checked call by call (the crowd records any difference); here wrapped native is backed.
        require(sumW == address(wrapped).balance, "wrapped native not backed one for one");
    }

    // Catches: a pool on a shared path left with stale reserves, a lower k after a swap, or lower reserves per share, once trades, adds, removes and donations interleave across pools; single-pool tests do not interleave.
    function invariant_pools_keep_reserves_and_value_per_share() public view {
        require(bytes(crowd.reservesBroken()).length == 0, crowd.reservesBroken());
        require(bytes(crowd.perShareBroken()).length == 0, crowd.perShareBroken());
        require(bytes(crowd.kBroken()).length == 0, crowd.kBroken());
        for (uint256 i = 0; i < crowd.poolCount(); i++) {
            (address p,) = crowd.poolAt(i);
            (uint112 r0, uint112 r1,) = IPoolRouterPool(p).getReserves();
            require(
                PoolRouterMath.perShareNotBelow(
                    r0, r1, IPoolRouterPool(p).totalSupply(), r0Open[i], r1Open[i], supplyOpen[i]
                ),
                "a pool's reserves per share are below its opening"
            );
        }
    }
}
