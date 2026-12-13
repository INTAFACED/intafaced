import type { Address } from 'viem';
import type { ProtocolPoolQuote, ProtocolRouteLeg, ProtocolRouteOptions, ProtocolSwapPairs } from '@intafaced/contracts';
import { quoteExactIn } from './build.js';

export interface RoutesChain {
  tokenBalanceAt(token: Address, holder: Address, blockNumber: bigint): Promise<bigint>;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const STALE_SURPLUS_BPS = 100n;

function isStale(held: bigint, reserve: bigint): boolean {
  if (held < reserve) return true;
  return (held - reserve) * 10_000n > reserve * STALE_SURPLUS_BPS;
}

export function blockBalances(chain: RoutesChain, maxEntries = 4_096): RoutesChain {
  let block = -1n;
  const seen = new Map<string, Promise<bigint>>();
  return {
    tokenBalanceAt(token, holder, blockNumber) {
      if (blockNumber !== block) {
        if (blockNumber < block) return chain.tokenBalanceAt(token, holder, blockNumber);
        block = blockNumber;
        seen.clear();
      }
      const key = `${token.toLowerCase()}:${holder.toLowerCase()}`;
      const hit = seen.get(key);
      if (hit) return hit;
      const read = chain.tokenBalanceAt(token, holder, blockNumber);
      read.catch(() => seen.delete(key));
      if (seen.size < maxEntries) seen.set(key, read);
      return read;
    },
  };
}

type Leg = Omit<ProtocolRouteLeg, 'status' | 'shortfall'> & { usable: boolean };

export async function routeOptions(
  chain: RoutesChain,
  pairs: ProtocolSwapPairs,
  input: { tokenIn: Address; tokenOut: Address; amountIn: bigint; exclude: readonly string[] },
): Promise<ProtocolRouteOptions> {
  const block = BigInt(pairs.blockNumber);
  const pools = pairs.pools.filter(
    (pool) =>
      (same(pool.token0, input.tokenIn) && same(pool.token1, input.tokenOut)) ||
      (same(pool.token1, input.tokenIn) && same(pool.token0, input.tokenOut)),
  );
  const legs: Leg[] = await Promise.all(
    pools.map(async (pool): Promise<Leg> => {
      const base = { pool: pool.pool, feeBps: pool.feeBps, quote: null, usable: false };
      const unavailable = (reason: 'stale' | 'no_liquidity' | 'unreadable'): Leg => ({ ...base, reason });
      let held0: bigint, held1: bigint;
      try {
        [held0, held1] = await Promise.all([
          chain.tokenBalanceAt(pool.token0 as Address, pool.pool as Address, block),
          chain.tokenBalanceAt(pool.token1 as Address, pool.pool as Address, block),
        ]);
      } catch {
        return unavailable('unreadable');
      }
      const reserve0 = BigInt(pool.reserve0);
      const reserve1 = BigInt(pool.reserve1);
      if (isStale(held0, reserve0) || isStale(held1, reserve1)) return unavailable('stale');
      const inIs0 = same(pool.token0, input.tokenIn);
      const reserveIn = inIs0 ? reserve0 : reserve1;
      const reserveOut = inIs0 ? reserve1 : reserve0;
      if (reserveIn === 0n || reserveOut === 0n) return unavailable('no_liquidity');
      let quoted: { amountOut: bigint; priceImpactBps: number };
      try {
        quoted = quoteExactIn({ amountIn: input.amountIn, reserveIn, reserveOut, feeBps: pool.feeBps });
      } catch {
        return unavailable('unreadable');
      }
      if (quoted.amountOut === 0n) return unavailable('no_liquidity');
      const quote: ProtocolPoolQuote = {
        amountOut: quoted.amountOut.toString(),
        priceImpactBps: quoted.priceImpactBps,
        reserveIn: reserveIn.toString(),
        reserveOut: reserveOut.toString(),
        feeBps: pool.feeBps,
        reservesFromChain: true,
        blockTimestampLast: pool.blockTimestampLast,
      };
      return { ...base, quote, usable: true, reason: null };
    }),
  );
  const out = (leg: Leg) => (leg.quote ? BigInt(leg.quote.amountOut) : -1n);
  legs.sort((a, b) => (out(a) === out(b) ? a.pool.localeCompare(b.pool) : out(a) > out(b) ? -1 : 1));
  const excluded = new Set(input.exclude.map((pool) => pool.toLowerCase()));
  const usable = legs.filter((leg) => leg.usable && !excluded.has(leg.pool.toLowerCase()));
  const best = usable[0] ? out(usable[0]) : null;
  const answer: ProtocolRouteLeg[] = legs.map(({ usable: ok, ...leg }) => {
    if (!ok) return { ...leg, status: 'unavailable', shortfall: null };
    if (excluded.has(leg.pool.toLowerCase())) return { ...leg, status: 'excluded', shortfall: null };
    if (leg.pool === usable[0]!.pool) return { ...leg, status: 'best', shortfall: null };
    return { ...leg, status: 'lost', shortfall: (best! - BigInt(leg.quote!.amountOut)).toString() };
  });
  return {
    venue: 'pool',
    blockNumber: pairs.blockNumber,
    tokenIn: input.tokenIn,
    tokenOut: input.tokenOut,
    amountIn: input.amountIn.toString(),
    legs: answer,
  };
}
