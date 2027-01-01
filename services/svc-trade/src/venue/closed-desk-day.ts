import { abs, add, compare, isNegative, min, mul, neg, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueBalanceGlance, UserVenueOrder, UserVenuePosition } from '@intafaced/venue-contracts';

/**
 * What a day is worth between two counts. Counting one reads every fill and funding payment since midnight, which weighs fifteen times a look
 * at the account. But with the desk closed only four things move a day: a price, a fill, a fee and funding. A price is the same for everybody
 * and is read once; the others change figures that one look shows. So a counted day is carried on from there, and only what the look can't
 * explain is counted again.
 */
export type Marks = ReadonlyMap<string, Amount>;

/** One look at an account. */
export interface AccountLook {
  readonly positions: readonly UserVenuePosition[];
  /** What no price changes: a fill, a fee, funding or a transfer does. Null: the venue doesn't say, so nothing can be carried on. */
  readonly cash: Amount | null;
  /** The coins that are no dollars. */
  readonly coins: string;
}

/** External: a second list of markets on Hyperliquid (`xyz:GOLD`) keeps money of its own, which the glance doesn't show. */
const elsewhere = (symbol: string): boolean => symbol.includes(':');

export function lookOf(positions: readonly UserVenuePosition[], glance: UserVenueBalanceGlance | null, asset: string): AccountLook {
  const settled = glance?.perps.settled ?? null;
  if (glance === null || settled === null || positions.some((p) => elsewhere(p.symbol))) return { positions, cash: null, coins: '' };
  const dollars = glance.spot.filter((b) => b.asset === asset).reduce((sum, b) => add(sum, b.total), ZERO);
  const coins = glance.spot.filter((b) => b.asset !== asset && b.total !== ZERO).map((b) => `${b.asset}=${b.total}`);
  return { positions, cash: add(settled, dollars), coins: coins.sort().join(' ') };
}

const held = (positions: readonly UserVenuePosition[]): string =>
  positions
    .map((p) => `${p.symbol} ${p.side} ${p.size} ${p.entryPrice}`)
    .sort()
    .join('|');

export const sameHolding = (a: readonly UserVenuePosition[], b: readonly UserVenuePosition[]): boolean => held(a) === held(b);

/** Nothing was traded between the two, as far as a look can tell. */
export const nothingTraded = (before: AccountLook, now: AccountLook): boolean =>
  before.cash !== null && now.cash !== null && before.coins === now.coins && sameHolding(before.positions, now.positions);

/** What these positions made since they were looked at, at other prices. One without a price counts as it was. */
function moved(positions: readonly UserVenuePosition[], marks: Marks): Amount {
  return positions.reduce((sum, p) => {
    const by = mul(p.size, sub(marks.get(p.symbol) ?? p.markPrice, p.markPrice), 'half-up');
    return add(sum, p.side === 'long' ? by : neg(by));
  }, ZERO);
}

export const lossIn = (result: Amount): Amount => (isNegative(result) ? neg(result) : ZERO);

/** The day at these prices, where nothing but a price moved since the look. */
export const resultAt = (day: { readonly result: Amount; readonly look: AccountLook }, marks: Marks): Amount =>
  add(day.result, moved(day.look.positions, marks));

/**
 * The day at the next look. Money that came may be a deposit, which is no win, so it isn't counted; money that went may be a withdrawal, which
 * is no loss, and is counted all the same. So the loss is never said too small, and exact where no money moved.
 */
export function carriedOn(day: { readonly result: Amount; readonly look: AccountLook }, now: AccountLook): Amount {
  const went = min(ZERO, sub(now.cash ?? ZERO, day.look.cash ?? ZERO));
  return add(resultAt(day, new Map(now.positions.map((p) => [p.symbol, p.markPrice]))), went);
}

/** Before a day was ever counted: what is open says where to begin. */
export const openResult = (positions: readonly UserVenuePosition[]): Amount =>
  positions.reduce((sum, p) => add(sum, p.unrealisedPnl), ZERO);

const levelOf = (o: UserVenueOrder): Amount => o.trigger?.price ?? o.price;

/** A price went through one of these orders, whichever way, so it may have filled. */
export const wentThrough = (orders: readonly UserVenueOrder[], from: Marks, to: Marks): boolean =>
  orders.some((o) => {
    const [a, b, level] = [from.get(o.symbol), to.get(o.symbol), levelOf(o)];
    return a !== undefined && b !== undefined && a !== b && compare(a, level) * compare(b, level) <= 0;
  });

/** A price stands within a thousandth of one of these orders, so the next trade may fill it. */
export const standsAt = (orders: readonly UserVenueOrder[], marks: Marks): boolean =>
  orders.some((o) => {
    const mark = marks.get(o.symbol);
    return mark !== undefined && abs(sub(mark, levelOf(o))) * 1000n <= abs(levelOf(o));
  });
