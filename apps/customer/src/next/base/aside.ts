/**
 * What is missing when more has to be set aside than there is. The exchange asks for the margin of every open trade at the price of now, so after a move against
 * them that can be more than the account is worth: then nothing is free, and two figures that can't both be true stand under each other until somebody says so.
 */
import type { Account, Dec, MarketId, Position, Short } from '../plug.ts';
import { add, cmp, isDec, mul, round, sub } from './dec.ts';
import { accountAmount } from './total.ts';
import { sharedOf } from './worst-day.ts';

const listOf = (market: MarketId | undefined): string => /^([^:]+):/.exec(market ?? '')?.[1] ?? '';

/** Worth, free and set aside of the whole account. Where each list of markets has money of its own, of all of them together. */
export const wholeOf = (a: Account): Short => a.together ?? a;
/** What the money is worth that the trades of this market's list have behind them. Null: that isn't known. */
export function worthBehind(a: Account, market?: MarketId): Dec | null {
  const list = listOf(market);
  return a.together ? (a.together.lists.find((one) => one.list === list)?.equity ?? null) : accountAmount(a, 'equity');
}

type Behind = Pick<Position, 'market' | 'marginMode' | 'margin' | 'profit' | 'dollar'>;
/** The isolated trades that took their money from what stands behind this market, in the same dollars as its worth. Null: at no known rate. */
function setApart(a: Account, market: MarketId, open: readonly Behind[]): readonly Behind[] | null {
  const own = open.filter((one) => one.marginMode === 'isolated');
  // One balance is USDC. What counts in another coin took nothing from it, and at what rate it would isn't known here.
  if (!a.together) return own.filter((one) => one.dollar === undefined);
  const there = own.filter((one) => listOf(one.market) === listOf(market));
  const rate = a.together.lists.find((one) => one.list === listOf(market))?.rate ?? null;
  if (there.length === 0 || rate === '1') return there;
  const at = (x: Dec): Dec => (rate !== null && isDec(x) ? mul(x, rate, 'half-up') : x);
  return rate === null ? null : there.map((one) => ({ ...one, margin: at(one.margin), profit: at(one.profit) }));
}
/** What of it a cross trade in each of these markets shares with the others: without what lies behind the isolated trades there. Null: that isn't known. */
export const behindEach = (a: Account | null, open: readonly Behind[]): Record<MarketId, Dec | null> =>
  Object.fromEntries(
    open.map(({ market }) => {
      const apart = a && setApart(a, market, open);
      return [market, apart && sharedOf(worthBehind(a, market), apart)];
    }),
  );

/** What a review calls the first of the three. Where the market has money of its own, it is that alone, and never the whole account. */
export const worthName = ({ before, after }: { before: Short; after: Short }, whole: string): string =>
  before.apart || after.apart ? 'Money behind it' : whole;

const cents = (x: Dec): Dec => round(x, 2, 'half-up');
/** Counted in the cents that stand on the screen, so that the three figures add up. Null: nothing is missing, or nobody knows. */
export function missing({ equity, marginUsed }: Pick<Short, 'equity' | 'marginUsed'>): Dec | null {
  if (equity === null || marginUsed === null) return null;
  const short = sub(cents(marginUsed), cents(equity));
  return cmp(short, '0') > 0 ? short : null;
}
/** Once this is through, or as it is now where nobody knows how it will be. `say` writes dollars the way that screen does. */
export function missingSays({ before, after }: { before: Short; after: Short }, say: (x: Dec) => string): string | null {
  const one = after.equity === null || after.marginUsed === null ? before : after,
    short = missing(one);
  if (short === null) return null;
  const needs = `need ${say(one.marginUsed!)} set aside, ${say(short)} more than`;
  return one.apart
    ? `Your trades here ${needs} lies behind them.${one.free === '0' ? ' Nothing new can be opened here.' : ''}`
    : `Your trades ${needs} you have.${one.free === '0' ? NOTHING_NEW : ''}`;
}
const NOTHING_NEW = ' Nothing new can be opened.';
/** The same about the whole account. What one list of markets has to spare helps no trade in another, so each that lacks something is counted by itself. */
export function wholeMissingSays(a: Account, say: (x: Dec) => string): string | null {
  if (!a.together) return missingSays({ before: a, after: a }, say);
  const lacking = a.together.lists.filter((one) => missing(one) !== null);
  if (lacking.length === 0) return null;
  const [needs, lacks] = [lacking.map((one) => cents(one.marginUsed!)), lacking.map((one) => missing(one)!)];
  return `Some of your trades need ${say(add('0', ...needs))} set aside, ${say(add('0', ...lacks))} more than lies behind them.${a.together.free === '0' ? NOTHING_NEW : ''}`;
}
