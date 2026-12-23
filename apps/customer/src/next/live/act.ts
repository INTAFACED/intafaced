import { add, dec, decOrNull, str, sub, sumOf, ZERO } from '../../data/decimal';
import type { Account, Known, MarketId, Short, WhatIf } from '../plug';
import { account, positions } from './account';
import { standsAt } from './figures';

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
export const standing = (): Short => {
  const now: Account | null = valueOf(account.read());
  return { equity: now?.equity ?? null, free: now?.free ?? null, marginUsed: now?.marginUsed ?? null };
};

/** The open positions at other prices, each up to where it ends. The margin they hold is left as it is now. */
export function whatIf(prices: Readonly<Record<MarketId, string>>): WhatIf {
  const held = valueOf(positions.read()) ?? [];
  const now = standing();
  const then = held.map((one) => {
    const asked = prices[one.market];
    const there = asked === undefined ? { price: one.mark, profit: dec(one.profit) ?? ZERO, ends: null } : standsAt(one, asked);
    return { market: one.market, ...there };
  });
  const openProfit = sumOf(then.map((row) => row.profit));
  const change = sub(openProfit, sumOf(held.map((one) => dec(one.profit) ?? ZERO)));
  const [equity, free] = [now.equity, now.free].map((one) => {
    const was = dec(one);
    return was === null ? null : add(was, change);
  }) as [bigint | null, bigint | null];
  return {
    equity: decOrNull(equity),
    free: free === null ? null : str(free < ZERO ? ZERO : free),
    openProfit: str(openProfit),
    positions: then.map((row) => ({ ...row, profit: str(row.profit) })),
  };
}
