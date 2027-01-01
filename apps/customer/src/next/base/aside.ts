/**
 * What is missing when more has to be set aside than there is. The exchange asks for the margin of every open trade at the price of now, so after a move against
 * them that can be more than the account is worth: then nothing is free, and two figures that can't both be true stand under each other until somebody says so.
 */
import { nearest } from './cents.ts';
import type { Account, Dec, MarketId, Position, Short } from '../plug.ts';
import { add, cmp, isDec, mul, sub, type Rounding } from './dec.ts';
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

type Counts = Pick<Position, 'market' | 'dollar'>;
/**
 * What one of the coin that a trade counts in is worth in dollars: the one answer, and the rate at which the account itself was converted. Null: not known.
 * Nobody takes it for 1 then: one USDH at 0.995 makes 898 of them $893.51.
 */
export function rateOf(a: Pick<Account, 'together'> | null, { market, dollar }: Counts): Dec | null {
  const own = a?.together?.lists.find((one) => one.list === listOf(market));
  return own ? own.rate : dollar === undefined ? '1' : null;
}
/**
 * The same for an amount that stands alone: what an order is worth, what a trade made. With one balance behind every list it is what that coin trades for. What
 * lies behind a trade there isn't said by it: that is the coin's own balance, which nobody reads, so what a trade can cost asks `rateOf`.
 */
export const coinRate = (a: Pick<Account, 'together' | 'rates'> | null, one: Counts): Dec | null =>
  rateOf(a, one) ?? ((one.dollar && !a?.together && a?.rates?.[one.dollar]) || null);
/** The same for each of them, for whoever has the trades and not the account. */
export const ratesEach = (a: Pick<Account, 'together'> | null, open: readonly Counts[]): Record<MarketId, Dec | null> =>
  Object.fromEntries(open.map((one) => [one.market, rateOf(a, one)]));
/** Where nobody brought the rates, only what counts in USDC has one. */
export const rateIn = (rates: Readonly<Record<MarketId, Dec | null>> | null | undefined, { market, dollar }: Counts): Dec | null =>
  rates ? (rates[market] ?? null) : dollar === undefined ? '1' : null;
/** An amount at such a rate, to the nearest 10^-18 unless it is said which way. Cents are made where it is written. */
export const atRate = (amount: Dec, rate: Dec | null, rounding: Rounding = 'half-up'): Dec | null =>
  rate === null ? null : rate === '1' ? amount : mul(amount, rate, rounding);
/** An amount of this trade in dollars. Null: its rate isn't known. */
export const inDollars = (one: Counts, amount: Dec, a: Pick<Account, 'together'> | null): Dec | null => atRate(amount, rateOf(a, one));
/** The same trade with each of its amounts in dollars, its price too, so that its size at that price is dollars as well. Null: its rate isn't known. */
export function tradeAt<T extends Pick<Position, 'mark' | 'margin' | 'profit'>>(one: T, rate: Dec | null): T | null {
  if (rate === null || rate === '1') return rate && one;
  const at = (x: Dec): Dec => (isDec(x) ? mul(x, rate, 'half-up') : x);
  return { ...one, mark: at(one.mark), margin: at(one.margin), profit: at(one.profit) };
}

type Behind = Pick<Position, 'market' | 'marginMode' | 'margin' | 'profit' | 'dollar'>;
/** The isolated trades that took their money from what stands behind this market, in the same dollars as its worth. Null: at no known rate. */
function setApart(a: Account, market: MarketId, open: readonly Behind[]): readonly Behind[] | null {
  const own = open.filter((one) => one.marginMode === 'isolated');
  // One balance is USDC. What counts in another coin took nothing from it, and at what rate it would isn't known here.
  if (!a.together) return own.filter((one) => one.dollar === undefined);
  const there = own.filter((one) => listOf(one.market) === listOf(market));
  if (there.length === 0) return there;
  const rate = rateOf(a, { market });
  return rate === null ? null : there.map((one) => tradeAt({ ...one, mark: '0' }, rate)!);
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

/** Counted in the cents that stand on the screen, so that the three figures add up. Null: nothing is missing, or nobody knows. */
export function missing({ equity, marginUsed }: Pick<Short, 'equity' | 'marginUsed'>): Dec | null {
  if (equity === null || marginUsed === null) return null;
  const short = sub(nearest(marginUsed), nearest(equity));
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
  const [needs, lacks] = [lacking.map((one) => nearest(one.marginUsed!)), lacking.map((one) => missing(one)!)];
  return `Some of your trades need ${say(add('0', ...needs))} set aside, ${say(add('0', ...lacks))} more than lies behind them.${a.together.free === '0' ? NOTHING_NEW : ''}`;
}
