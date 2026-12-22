import { add, dec, str, sub, sumOf, times, ZERO } from '../../data/decimal';
import type { Account, Known, MarketId, Plug, Position, Preview, Problem, Short, WhatIf } from '../plug';
import { account, positions } from './account';

/** What a screen may do. Until sending is connected each of these says so, and nothing is ever sent. */
export type Acts = Pick<Plug, 'preview' | 'whatIf' | 'say' | 'review' | 'send'>;

const words = 'Sending is not connected yet.';
const problems: readonly Problem[] = [{ field: 'account', words, weight: 'stops' }];

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
/** The contract has no word for "not known" here: before the account is read this is zero, and `problems` stops the draft. */
const standing = (): Short => {
  const now: Account | null = valueOf(account.read());
  return { equity: now?.equity ?? '0', free: now?.free ?? '0', marginUsed: now?.marginUsed ?? '0' };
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
function whatIf(prices: Readonly<Record<MarketId, string>>): WhatIf {
  const held = valueOf(positions.read()) ?? [];
  const now = standing();
  const then = held.map((one) => {
    const price = prices[one.market] ?? one.mark;
    return { one, price, profit: prices[one.market] === undefined ? (dec(one.profit) ?? ZERO) : profitAt(one, price) };
  });
  const openProfit = sumOf(then.map((row) => row.profit));
  const change = sub(openProfit, sumOf(held.map((one) => dec(one.profit) ?? ZERO)));
  const free = add(dec(now.free) ?? ZERO, change);
  return {
    equity: str(add(dec(now.equity) ?? ZERO, change)),
    free: str(free < ZERO ? ZERO : free),
    openProfit: str(openProfit),
    positions: then.map(({ one, price, profit }) => ({ market: one.market, profit: str(profit), ends: endOf(one, price) })),
  };
}

export const acts: Acts = {
  preview: (): Preview => ({
    problems,
    size: null,
    value: null,
    margin: null,
    price: null,
    slippage: null,
    worst: null,
    fee: null,
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: standing(),
    after: standing(),
  }),
  whatIf,
  say: () => ({ draft: null, parts: [], problems, next: [] }),
  review: () => Promise.resolve({ refused: 'next.not_connected', words }),
  send: () => Promise.resolve({ result: 'refused', code: 'next.not_connected', words }),
};
