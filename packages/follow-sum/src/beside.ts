/**
 * What a copy really made beside what the sum says it should have, and where the difference comes from. Both hold the same markets from the same
 * moment with the same money, so every dollar between them has one of these reasons, and together they are the difference to the last digit.
 */
import { SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

/** One order that was filled, or that the sum says would have been. */
export interface Done {
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  /** Everything that was paid for it. */
  readonly fee: Amount;
  /** The exchange closed it by force: what it covered of the loss, or kept of the money behind it, below zero. */
  readonly settled?: Amount;
  readonly atMs: number;
  /** The trader's trade it answers. Null: none, so a stop, a limit or the person closed it. */
  readonly fill: string | null;
}
export interface Side {
  readonly orders: readonly Done[];
  /** What holding brought. Below zero: it was paid. */
  readonly funding: Amount;
}
/** `ended`: only one of the two stopped. Any name but the first three is a reason why the copy held something else than the sum. */
export type Why = 'price' | 'fees' | 'funding' | (string & {});
export interface Reason {
  readonly why: Why;
  /** Above zero: the copy has more because of it. */
  readonly amount: Amount;
  /** On so many orders. */
  readonly orders: number;
}
export interface Beside {
  /** What each has made, with what is open at the same prices. */
  readonly copy: Amount;
  readonly page: Amount;
  /** The largest first. They add up to `copy - page`. */
  readonly reasons: readonly Reason[];
}

const signed = ({ side, size }: Pick<Done, 'side' | 'size'>): Amount => (side === 'buy' ? size : -size);
/** Products of two amounts are added up whole and cut once, down also below zero. */
const cut = (whole: bigint): Amount => (whole % SCALE !== 0n && whole < 0n ? whole / SCALE - 1n : whole / SCALE);

interface Both {
  readonly atMs: number;
  readonly fill: string | null;
  page: Done | null;
  readonly copy: Done[];
}
interface Found {
  whole: bigint;
  orders: number;
}

/**
 * `prices`: what one of each market is worth at the end, for both. `whyNot`: why the copy did something else than the sum for this trade of the
 * trader's. `own`: why it did something no trade of theirs asked for. The sum answers a trade with one order at most.
 *
 * What the copy holds beside the sum is kept as so many parts, each with its own reason. Whoever wasn't in a trade can't close it with them either, so a
 * part goes on until the sum closes its position: only then is known what that reason took or brought. Whatever both did counts as `price`.
 */
export function beside(
  { page, copy }: { readonly page: Side; readonly copy: Side },
  {
    prices,
    whyNot,
    own,
  }: {
    readonly prices: ReadonlyMap<string, Amount>;
    readonly whyNot: (fill: string) => Why;
    readonly own: (order: Done) => Why;
  },
): Beside {
  const byCoin = new Map<string, Map<string, Both>>();
  const at = (order: Done, key: string): Both => {
    const coin = byCoin.get(order.coin) ?? new Map<string, Both>();
    const both = coin.get(key) ?? { atMs: order.atMs, fill: order.fill, page: null, copy: [] };
    byCoin.set(order.coin, coin.set(key, both));
    return both;
  };
  for (const [n, order] of page.orders.entries()) {
    const both = at(order, order.fill ?? `page ${n}`);
    if (both.page) throw new Error('two orders of the sum for one trade');
    both.page = order;
  }
  for (const [n, order] of copy.orders.entries()) at(order, order.fill ?? `copy ${n}`).copy.push(order);
  const found = new Map<Why, Found>();
  const because = (why: Why, whole: bigint, orders = 0): void => {
    const one = found.get(why) ?? { whole: 0n, orders: 0 };
    found.set(why, { whole: one.whole + whole, orders: one.orders + orders });
  };
  let made = 0n;
  for (const [coin, all] of byCoin) {
    const last = prices.get(coin);
    if (last === undefined) throw new Error('a market without a price at the end');
    /** What the sum holds, and by how much the copy holds something else, with the reason. */
    let held: Amount = ZERO;
    const parts = new Map<Why, Amount>();
    for (const both of [...all.values()].sort((a, b) => a.atMs - b.atMs)) {
      const [first] = both.copy;
      const by = both.page ?? first;
      if (!by) continue;
      const should = both.page ? signed(both.page) : ZERO;
      const did = both.copy.reduce((sum, order) => sum + signed(order), ZERO);
      // As much of its position as the sum closes with this order closes every part as well, at the same price.
      const closes = held !== ZERO && should !== ZERO && held > ZERO !== should > ZERO ? least(far(should), far(held)) : ZERO;
      let rest = did - should;
      for (const [why, size] of closes === ZERO ? [] : parts) {
        const change = -(size * closes) / far(held);
        rest -= change;
        because(why, change * (last - by.price));
        if (size + change === ZERO) parts.delete(why);
        else parts.set(why, size + change);
      }
      if (rest !== ZERO) {
        const why = both.fill !== null ? whyNot(both.fill) : both.page === null ? own(by) : 'ended';
        because(why, rest * (last - by.price), 1);
        const size = (parts.get(why) ?? ZERO) + rest;
        if (size === ZERO) parts.delete(why);
        else parts.set(why, size);
      }
      held += should;
      made += should * (last - by.price);
      because(
        'price',
        both.copy.reduce((sum, order) => sum + signed(order) * (by.price - order.price), 0n),
        both.copy.length,
      );
    }
  }
  for (const order of copy.orders) if (order.settled) because(order.fill === null ? own(order) : 'price', order.settled * SCALE);
  const feesOf = ({ orders }: Side): Amount => orders.reduce((sum, { fee }) => sum + fee, ZERO);
  because('fees', (feesOf(page) - feesOf(copy)) * SCALE, copy.orders.length);
  because('funding', (copy.funding - page.funding) * SCALE);
  const ofPage = cut(made) - feesOf(page) + page.funding;
  const reasons = [...found].map(([why, { whole, orders }]) => ({ why, amount: cut(whole), orders }));
  return {
    copy: reasons.reduce((sum, { amount }) => sum + amount, ofPage),
    page: ofPage,
    reasons: reasons.filter(({ amount }) => amount !== ZERO).sort((a, b) => (far(b.amount) > far(a.amount) ? 1 : -1)),
  };
}
const least = (a: Amount, b: Amount): Amount => (a < b ? a : b);
const far = (amount: Amount): Amount => (amount < ZERO ? -amount : amount);
