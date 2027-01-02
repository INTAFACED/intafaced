/**
 * The worst a position can do to the money behind it, from now until its last stop has filled. Every position goes to its worst moment
 * on its own way and these moments are added up, so it doesn't matter which price moves first. The attack in `storm.test.ts` checks it.
 */
import type { PublicBook } from '@intafaced/account-reader';
import {
  ONE,
  copyOf,
  figures,
  forcedCloseOf,
  maintenance,
  max,
  min,
  mul,
  must,
  parse,
  profitAt,
  sum,
  type Amount,
  type Dir,
  type Look,
  type Place,
  type Pos,
  type Rules,
} from './sums.js';

/** A stop at the exchange: its price, how much of the position it closes, and the last price at which it still sells. */
export interface Sure {
  price: Amount;
  size: Amount;
  worst: Amount;
  /** Of several counted as one: the price of the nearest. The first of them goes off there. */
  near?: Amount;
}
/**
 * One that nobody can count on: it goes with a target, or has too little room to fill, or may only sell at its own price. It can still
 * fill first and at a bad price, and that costs money before the stops that count come.
 */
export type Loose = Sure;
/**
 * Any other order that closes some of it: a target, a limit, a stop the price has passed. It may fill at any time, at its last price. One of
 * a kind we don't know fills `anywhere`: ten percent past the price as well.
 */
export interface Other extends Sure {
  anywhere: boolean;
}

/**
 * The exchange fills a stop at the market up to ten percent past its price, and leaves the rest of it unfilled. So a yes has to hold with
 * every stop filled that badly. In 4,568 real ones (1 September to 22 December 2026) the worst was 7.1 % past.
 */
export const MOST = parse('0.1');
const ofOthers = (m: Rules): boolean => m.coin.includes(':');
/** The highest fee for trading at the market, with the highest one an app may add. */
export const feeOf = (m: Rules): Amount => (ofOthers(m) ? parse('0.0037') : parse('0.0015'));
/** What the own size does to the book, three times over, still has to fit into the ten percent, next to an ordinary miss of two. */
export const THIN = parse('0.08') / 3n;

/** Orders farther away than this don't count: with that ordinary miss, a stop would leave there what it still has to sell. */
const REACH = parse('0.08');
interface Sized {
  dir: Dir;
  size: Amount;
}
/** How far below its price now a long would sell all of itself into this book, on average. Null: the book can't take it. */
export function pushOf({ dir, size }: Sized, book: PublicBook, mark: Amount): Amount | null {
  let left = size;
  let cost = 0n;
  for (const level of dir === 1 ? book.bids : book.asks) {
    const taken = min(left, level.size);
    const away = BigInt(dir) * (mark - level.price);
    if (taken > 0n && away > mul(mark, REACH)) return null;
    cost += taken * max(0n, away);
    left -= taken;
  }
  return left > 0n || mark <= 0n ? null : ((cost / size) * ONE) / mark;
}
/** So much of it this book takes within the same bounds. A tenth stays out, because a book moves, and the rest has three figures. */
export function fitsIn({ dir, size }: Sized, book: PublicBook, { mark, step }: { mark: Amount; step: Amount }): Amount {
  const far = mul(mark, THIN);
  let have = 0n;
  let cost = 0n;
  for (const level of dir === 1 ? book.bids : book.asks) {
    const away = max(0n, BigInt(dir) * (mark - level.price));
    if (away > mul(mark, REACH)) break;
    const room = away <= far ? level.size : min(level.size, ((mul(far, have) - cost) * ONE) / (away - far));
    have += room;
    cost += mul(room, away);
    if (room < level.size) break;
  }
  const most = (min(size, have) * 9n) / 10n;
  return most - (most % max(step, 10n ** BigInt(Math.max(0, String(most).length - 3))));
}

/**
 * An hour of funding costs three times today's rate, never less than a hundredth of a percent, and never more than the exchange takes.
 * `aside` is there for a rate that turns: in 73,504 stretches of eight hours the rest was 0.32 % too little at the worst.
 */
const COST = { times: 3n, least: parse('0.0001'), most: parse('0.005'), aside: parse('0.0035') };
/** What holding a position for so many hours may cost, as a share of its value. */
export const holdShare = (funding: Amount, dir: Dir, hours: number): Amount =>
  hours === 0 ? 0n : min(COST.most, max(COST.least, COST.times * BigInt(dir) * funding)) * BigInt(hours) + COST.aside;
/**
 * The same account at the end of the night, its funding paid. What is received may turn, so it never counts. A short that loses gets bigger
 * with the price, and so does what it pays: it counts as if it stood all night at its farthest stop, or at its forced close where no stop
 * covers all of it.
 */
export function later(
  place: Place,
  look: Look,
  { hours, money, outsOf }: { hours: number; money: boolean; outsOf: (p: Pos) => readonly Sure[] },
): Place {
  const then = copyOf(place);
  const sums = figures(place, look);
  for (const [i, p] of then.pos.entries()) {
    const price = look.live(p.market);
    const mark = price?.mark ?? 0n;
    const outs = outsOf(p);
    const farthest = (): Amount => {
      if (p.dir === 1) return 0n;
      const last = outs.reduce((a, x) => max(a, x.price), 0n);
      return sum(outs.map(({ size }) => size)) >= p.size || !money
        ? last
        : max(last, forcedCloseOf(place, look, { p: must(place.pos[i]), f: sums }) ?? 0n);
    };
    const share = holdShare(price?.funding ?? 0n, p.dir, hours);
    // A stop that `repairsOf` gives is at most five percent away, and a long can rise so far before it falls.
    const dearest = max(mul(max(mark, price?.index ?? 0n), parse('1.05')), farthest());
    const pays = mul(mul(p.size, dearest), share);
    then.cash -= pays;
    // Without its open profit, a winner's own margin can be below zero.
    if (p.iso !== null) p.iso -= pays;
  }
  return then;
}

/** One position and its stops, the nearest first. */
export interface Leg {
  pos: Pos;
  market: Rules;
  mark: Amount;
  outs: readonly Sure[];
  loose: readonly Loose[];
  other: readonly Other[];
}
const lostAt = (l: Leg, price: Amount): Amount => BigInt(l.pos.dir) * (l.mark - price);
/** The first price lies further against the person than the second. */
const beyond = ({ pos }: Leg, a: Amount, b: Amount): boolean => BigInt(pos.dir) * (a - b) < 0n;
/** What it takes when all of it stands at a price: the loss from now, and what the exchange wants kept for it there. */
export const stands = (l: Leg, price: Amount): Amount => mul(l.pos.size, lostAt(l, price)) + maintenance(l.market, mul(l.pos.size, price));

/** Where the price stands when it has leapt so far past this one. */
const leapOf = (l: Leg, price: Amount, past: Amount): Amount => mul(price, ONE - BigInt(l.pos.dir) * past);
/** The worst price at which a stop fills: its own limit, or nearer than that when prices leap less far. */
function fillOf(l: Leg, { price, worst }: Sure, past: Amount): Amount {
  const at = leapOf(l, price, past);
  return past === MOST || beyond(l, at, worst) ? worst : at;
}
/**
 * The most it takes when the price has come as far as `mark`. A stop that should have filled before that has filled. Of the others that
 * went off, nobody knows which filled first: so the ones with the worst price have, one after the other, and the worst of these moments
 * counts. With margin of its own the part of a closed piece may leave with it: then all of it counts at the worst of these prices.
 */
function takesAt(l: Leg, mark: Amount, past: Amount): Amount {
  const fee = feeOf(l.market);
  const sold = (price: Amount): Amount => lostAt(l, price) + mul(price, fee);
  const isNearer = ({ price }: Sure): boolean => beyond(l, mark, leapOf(l, price, past));
  const worstFirst = (all: readonly Sure[]): Sure[] =>
    all.map((x) => ({ ...x, worst: fillOf(l, x, past) })).sort((a, b) => (a.worst === b.worst ? 0 : beyond(l, a.worst, b.worst) ? -1 : 1));
  const isMet = ({ price, near }: Sure): boolean => !beyond(l, near ?? price, mark);
  const leapt = leapOf(l, mark, past);
  const other = l.other.map((x) =>
    x.anywhere ? { price: mark, size: x.size, worst: past === MOST && beyond(l, x.worst, leapt) ? x.worst : leapt } : x,
  );
  const near = worstFirst(l.outs.filter(isNearer));
  const open = worstFirst([
    ...l.outs.filter((x) => isMet(x) && !isNearer(x)),
    // Closed at a better price than this it would only help.
    ...[...l.loose.filter(isMet), ...other].filter((x) => beyond(l, fillOf(l, x, past), mark)),
  ]);
  if (l.pos.iso !== null) {
    const price = [...near, ...open].reduce((worst, x) => (beyond(l, x.worst, worst) ? x.worst : worst), mark);
    return stands(l, price) + mul(l.pos.size, mul(price, fee));
  }
  const nearSize = sum(near.map(({ size }) => size));
  const nearLost = sum(near.map(({ size, worst }) => mul(size, sold(worst))));
  const sell = (much: Amount, from: readonly Sure[]): { lost: Amount; left: Amount } => {
    let left = much;
    let lost = 0n;
    for (const { size, worst } of from) {
      if (left === 0n) break;
      const some = min(left, size);
      lost += mul(some, sold(worst));
      left -= some;
    }
    return { lost, left };
  };
  let left = l.pos.size;
  let lost = 0n;
  const now = (): Amount => {
    const before = nearSize <= left ? { lost: nearLost, left: left - nearSize } : sell(left, near);
    return lost + before.lost + mul(before.left, lostAt(l, mark)) + maintenance(l.market, mul(before.left, mark));
  };
  let most = now();
  for (const { size, worst } of open) {
    const some = min(left, size);
    lost += mul(some, sold(worst));
    left -= some;
    most = max(most, now());
  }
  return most;
}
/** The worst moment on the way to these prices. */
const worstOf = (l: Leg, marks: readonly Amount[], past: Amount): Amount =>
  [...new Set(marks)].reduce((most, mark) => max(most, takesAt(l, mark, past)), stands(l, l.mark));

/** So many stops of one position are weighed one by one. An account may have a thousand, and every second it is judged again. */
export const ONE_BY_ONE = 60;
/** Neighbours count as one: it goes off with the first of them, must have filled only with the last, and fills at the worst of theirs. */
function fewer<T extends Sure>(l: Leg, all: readonly T[]): readonly T[] {
  if (all.length <= ONE_BY_ONE) return all;
  const sorted = [...all].sort((a, b) => (a.price === b.price ? 0 : beyond(l, b.price, a.price) ? -1 : 1));
  const many = Math.ceil(all.length / ONE_BY_ONE);
  return Array.from({ length: Math.ceil(all.length / many) }, (_, i) => {
    const some = sorted.slice(i * many, (i + 1) * many);
    return {
      ...must(some.at(-1)),
      near: must(some[0]).price,
      size: sum(some.map(({ size }) => size)),
      worst: some.reduce((worst, x) => (beyond(l, x.worst, worst) ? x.worst : worst), must(some[0]).worst),
    };
  });
}
const bundled = (l: Leg): Leg => {
  const [anywhere, fixed] = [l.other.filter((x) => x.anywhere), l.other.filter((x) => !x.anywhere)];
  return { ...l, outs: fewer(l, l.outs), loose: fewer(l, l.loose), other: [...fewer(l, anywhere), ...fewer(l, fixed)] };
};

/**
 * What it takes at its worst moment, until its last stop has filled. A stop that is still open lets the price go no further past it than
 * ten percent, so only the prices where one of them has to fill at last can be the worst.
 */
export function takes(one: Leg, past = MOST): Amount {
  const l = bundled(one);
  return worstOf(
    l,
    l.outs.map(({ price }) => leapOf(l, price, past)),
    past,
  );
}
/** The money behind a position with margin of its own, or behind all that share the account's. */
export const behind = (place: Place, look: Look, p: Pos): Amount =>
  p.iso === null ? figures(place, look).shared : p.iso + profitAt(p, must(look.mark(p.market)));
