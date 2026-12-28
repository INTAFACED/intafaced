/**
 * What is missing when more has to be set aside than there is. The exchange asks for the margin of every open trade at the price of now, so after a move against
 * them that can be more than the account is worth: then nothing is free, and two figures that can't both be true stand under each other until somebody says so.
 */
import type { Account, Dec, MarketId, Position, Short } from '../plug.ts';
import { cmp, round, sub } from './dec.ts';
import { accountAmount } from './total.ts';
import { sharedOf } from './worst-day.ts';

const listOf = (market: MarketId): string => /^([^:]+):/.exec(market)?.[1] ?? '';
/** What the money is worth that a cross trade in each of these markets shares with the others. Null: that isn't known. */
export const behindEach = (
  a: Account | null,
  open: readonly Pick<Position, 'market' | 'marginMode' | 'margin' | 'profit' | 'dollar'>[],
): Record<MarketId, Dec | null> =>
  Object.fromEntries(
    open.map(({ market }) => {
      const list = listOf(market);
      if (a?.apart && list !== '') return [market, null];
      // One balance is USDC. What counts in another coin took nothing from it, and at what rate it would isn't known here.
      const from = open.filter((one) => (a?.apart ? listOf(one.market) === '' : one.dollar === undefined));
      return [market, sharedOf(accountAmount(a, 'equity'), from)];
    }),
  );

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
  return (
    short &&
    `Your trades need ${say(one.marginUsed!)} set aside, ${say(short)} more than you have.${one.free === '0' ? ' Nothing new can be opened.' : ''}`
  );
}
