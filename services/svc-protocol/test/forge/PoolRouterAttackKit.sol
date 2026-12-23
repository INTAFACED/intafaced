// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * Shared pieces for the pool, liquidity and router attack tests (`PoolRouter*.t.sol`). TEST code only.
 *
 * No forge-std here (the folder vendors none), so the cheatcodes and the invariant target type are declared by hand.
 */

/// The Foundry cheatcodes these tests use.
interface PoolRouterVm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function warp(uint256) external;
    function deal(address, uint256) external;
    function expectRevert(bytes4) external;
    function expectRevert(bytes calldata) external;
    function expectRevert() external;
    function assume(bool) external;
}

PoolRouterVm constant prVm = PoolRouterVm(address(uint160(uint256(keccak256("hevm cheat code")))));

/// What `targetSelectors()` returns to Foundry's invariant runner: which functions of which contract it may call.
struct PoolRouterFuzzSelector {
    address addr;
    bytes4[] selectors;
}

library PoolRouterMath {
    /// `x` folded into [lo, hi] (inclusive), keeping small inputs small so edge values stay reachable.
    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        require(lo <= hi, "bound");
        if (x >= lo && x <= hi) return x;
        uint256 size = hi - lo;
        if (size == type(uint256).max) return x;
        return lo + (x % (size + 1));
    }

    /// The full 512-bit product of a and b, as (high, low) words.
    function mul512(uint256 a, uint256 b) internal pure returns (uint256 hi, uint256 lo) {
        unchecked {
            lo = a * b;
            uint256 mm = mulmod(a, b, type(uint256).max);
            hi = mm - lo - (mm < lo ? 1 : 0);
        }
    }

    /// a * b <= c * d, exactly, for any uint256 inputs.
    function productLte(uint256 a, uint256 b, uint256 c, uint256 d) internal pure returns (bool) {
        (uint256 h1, uint256 l1) = mul512(a, b);
        (uint256 h2, uint256 l2) = mul512(c, d);
        return h1 < h2 || (h1 == h2 && l1 <= l2);
    }

    /**
     * True when the reserves per share have not fallen: r0 * r1 / supply^2 now is at least what it was before.
     * Exact (no division), for reserves up to 2^112 and supplies up to 2^128.
     */
    function perShareNotBelow(uint256 r0, uint256 r1, uint256 supply, uint256 r0Was, uint256 r1Was, uint256 supplyWas)
        internal
        pure
        returns (bool)
    {
        // r0Was * r1Was * supply^2 <= r0 * r1 * supplyWas^2
        return productLte(r0Was * r1Was, supply * supply, r0 * r1, supplyWas * supplyWas);
    }

    /// k never falls: r0 * r1 now >= r0Was * r1Was.
    function kNotBelow(uint256 r0, uint256 r1, uint256 r0Was, uint256 r1Was) internal pure returns (bool) {
        return r0Was * r1Was <= r0 * r1;
    }

    /// The constant-product output for an exact input with the fee taken on the input (bps of 10,000).
    function amountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut, uint256 feeBps)
        internal
        pure
        returns (uint256)
    {
        if (amountIn == 0 || reserveIn == 0 || reserveOut == 0) return 0;
        uint256 withFee = amountIn * (10_000 - feeBps);
        return (withFee * reserveOut) / (reserveIn * 10_000 + withFee);
    }
}
