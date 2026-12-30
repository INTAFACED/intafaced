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

const signed = ({ side, size }: Pick<Done, 'side' | 'size'>): bigint => (side === 'buy' ? size : -size);
/** Products of two amounts are added up whole and cut once, down also below zero. */
const cut = (whole: bigint): Amount => (whole % SCALE !== 0n && whole < 0n ? whole / SCALE - 1n : whole / SCALE);

interface Both {
  readonly atMs: number;
  readonly fill: string | null;
  readonly page: Done[];
  readonly copy: Done[];
}

/**
 * `prices`: what one of each market is worth at the end, for both. `whyNot`: why the copy didn't do what the sum did for this trade of the trader's.
 * `own`: why it did something no trade of theirs asked for.
 *
 * A trade that was missed has more behind it than itself: whoever wasn't in it can't close it with them either. So once the two hold something else,
 * all that follows in that market has the same reason until they hold the same again.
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
  for (const [name, { orders }] of [
    ['page', page],
    ['copy', copy],
  ] as const)
    for (const [at, order] of orders.entries()) {
      const coin = byCoin.get(order.coin) ?? new Map<string, Both>();
      byCoin.set(order.coin, coin);
      const key = order.fill ?? `${name} ${at}`;
      const both = coin.get(key) ?? { atMs: order.atMs, fill: order.fill, page: [], copy: [] };
      both[name].push(order);
      coin.set(key, both);
    }
  const found = new Map<Why, { whole: bigint; orders: number }>();
  const because = (why: Why, whole: bigint, orders = 1): void => {
    if (whole === 0n) return;
    const one = found.get(why) ?? { whole: 0n, orders: 0 };
    found.set(why, { whole: one.whole + whole, orders: one.orders + orders });
  };
  let made = 0n;
  for (const [coin, all] of byCoin) {
    const price = prices.get(coin);
    if (price === undefined) throw new Error('a market without a price at the end');
    let [heldPage, heldCopy, why]: [bigint, bigint, Why | null] = [0n, 0n, null];
    for (const both of [...all.values()].sort((a, b) => a.atMs - b.atMs)) {
      const sum = (orders: readonly Done[]): bigint => orders.reduce((all, order) => all + signed(order), 0n);
      const worth = (orders: readonly Done[]): bigint => orders.reduce((all, order) => all + signed(order) * (price - order.price), 0n);
      const [did, should] = [sum(both.copy), sum(both.page)];
      made += worth(both.page);
      const first = both.copy[0];
      if (did !== should) why ??= both.fill === null ? (first ? own(first) : 'ended') : whyNot(both.fill);
      // As much of it as both did, at two prices. The rest of either was done by one of them alone.
      const same = did > 0n === should > 0n ? (did > 0n ? min(did, should) : -min(-did, -should)) : 0n;
      const [mine, theirs] = [worth(both.copy), worth(both.page)];
      if (did === should) because('price', mine - theirs);
      else if (same === 0n) because(why ?? 'ended', mine - theirs);
      else {
        // Each side's own middle price, so that nothing gets lost between the two parts.
        const [ofMine, ofTheirs] = [(mine * same) / did, (theirs * same) / should];
        because('price', ofMine - ofTheirs);
        because(why ?? 'ended', mine - ofMine - (theirs - ofTheirs));
      }
      [heldPage, heldCopy] = [heldPage + should, heldCopy + did];
      if (heldPage === heldCopy) why = null;
    }
  }
  const feesOf = ({ orders }: Side): Amount => orders.reduce((all, { fee }) => all + fee, ZERO);
  because('fees', (feesOf(page) - feesOf(copy)) * SCALE, copy.orders.length);
  because('funding', (copy.funding - page.funding) * SCALE);
  const ofPage = cut(made) - feesOf(page) + page.funding;
  const reasons = [...found].map(([why, { whole, orders }]) => ({ why, amount: cut(whole), orders }));
  const between = reasons.reduce((all, { amount }) => all + amount, ZERO);
  return {
    copy: ofPage + between,
    page: ofPage,
    reasons: reasons.filter(({ amount }) => amount !== ZERO).sort((a, b) => (far(b.amount) > far(a.amount) ? 1 : -1)),
  };
}
const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const far = (amount: Amount): Amount => (amount < ZERO ? -amount : amount);
