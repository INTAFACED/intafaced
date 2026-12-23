import { add, dec, decOrNull, str, sub, sumOf, times, ZERO } from '../../data/decimal';
import type { Account, Known, MarketId, Position, Short, WhatIf } from '../plug';
import { account, positions } from './account';

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
export const standing = (): Short => {
  const now: Account | null = valueOf(account.read());
  return { equity: now?.equity ?? null, free: now?.free ?? null, marginUsed: now?.marginUsed ?? null };
};

function profitAt(one: Position, price: string): bigint {
  const moved = sub(dec(price) ?? ZERO, dec(one.entry) ?? ZERO);
  const long = times(moved, dec(one.size) ?? ZERO);
  return one.side === 'long' ? long : -long;
}

function endOf(one: Position, price: string): 'stop' | 'target' | 'liquidation' | null {
  const at = dec(price) ?? ZERO;
  const passed = (level: string | null | undefined, falls: boolean) => {
    const there = dec(level);
    return there !== null && (falls === (one.side === 'long') ? at <= there : at >= there);
  };
  if (passed(one.stop?.trigger, true)) return 'stop';
  if (passed(one.liquidation, true)) return 'liquidation';
  return passed(one.target?.trigger, false) ? 'target' : null;
}

/** The open positions at other prices. The margin they hold is left as it is now. */
export function whatIf(prices: Readonly<Record<MarketId, string>>): WhatIf {
  const held = valueOf(positions.read()) ?? [];
  const now = standing();
  const then = held.map((one) => {
    const price = prices[one.market] ?? one.mark;
    return { one, price, profit: prices[one.market] === undefined ? (dec(one.profit) ?? ZERO) : profitAt(one, price) };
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
    positions: then.map(({ one, price, profit }) => ({ market: one.market, profit: str(profit), ends: endOf(one, price) })),
  };
}
