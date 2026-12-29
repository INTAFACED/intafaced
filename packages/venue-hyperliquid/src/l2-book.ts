import { type Amount, ZERO } from '@intafaced/ledger-client/money';
import { amt, arr, int, obj, str, type Json } from './wire-json.js';

/** External: Hyperliquid's `l2` stream sends at most this many levels a side; one more means a removal was missed. */
export const L2_LEVELS = 20;

interface L2Level {
  readonly px: string;
  readonly sz: string;
  readonly price: Amount;
}
type L2Sides = readonly [readonly L2Level[], readonly L2Level[]];

export interface L2Book {
  readonly coin: string;
  readonly timeMs: number;
  /** True until a change is applied to it. */
  readonly asSent: boolean;
  readonly sides: L2Sides;
}

export type L2Message = { readonly whole: L2Book } | { readonly coin: string; readonly change: { [key: string]: Json } };

/** True for a plain size above zero that `amt` reads without a change. Whatever it says no to goes to `amt`, which knows the words. */
function plainlyAboveZero(size: Json | undefined): boolean {
  if (typeof size !== 'string' || size.length > 20) return false;
  let dot = -1;
  let more = false;
  for (let at = 0; at < size.length; at += 1) {
    const code = size.charCodeAt(at);
    if (code === 46 && dot < 0 && at > 0) dot = at;
    else if (code < 48 || code > 57) return false;
    else if (code !== 48) more = true;
  }
  return more && dot !== size.length - 1 && size.length - dot <= 19;
}

/** `known` is a level the book holds at the same price, which is then not worked out again. */
function levelOf(px: Json | undefined, sz: Json | undefined, known?: L2Level): L2Level {
  if (!plainlyAboveZero(sz) && amt(sz, 'l2 size') <= ZERO) throw new Error('an l2 level has no size');
  if (known !== undefined && known.sz === sz) return known;
  return { px: str(px, 'l2 price'), sz: str(sz, 'l2 size'), price: known === undefined ? amt(px, 'l2 price') : known.price };
}

function inStep(book: L2Book): L2Book {
  const [bids, asks] = book.sides;
  if (bids.length > L2_LEVELS || asks.length > L2_LEVELS) throw new Error(`an l2 side holds more than ${L2_LEVELS} levels`);
  const [bid, ask] = [bids[0], asks[0]];
  if (bid && ask && bid.price >= ask.price) throw new Error('the best l2 bid is not below the best ask');
  return book;
}

/** Whether `a` stands nearer to the top of its side than `b`: the highest bid and the lowest ask come first. */
const above = (a: L2Level, b: L2Level, side: 0 | 1): boolean => (side === 0 ? a.price > b.price : a.price < b.price);

/** The exchange sends a side in order, so it is sorted only when it is not. */
const sideOf = (levels: L2Level[], side: 0 | 1): L2Level[] =>
  levels.every((level, at) => {
    const higher = levels[at - 1];
    return higher === undefined || !above(level, higher, side);
  })
    ? levels
    : levels.sort((a, b) => (above(a, b, side) ? -1 : above(b, a, side) ? 1 : 0));

/** Of levels with one price the last one counts. */
const eachOnce = (levels: L2Level[]): L2Level[] =>
  levels.some((level, at) => level.price === levels[at + 1]?.price)
    ? levels.filter((level, at) => level.price !== levels[at + 1]?.price)
    : levels;

/** One walk down the side: what is held less what is gone, and `put` in its place or over the level with its price. Both are in order. */
function walked(
  held: readonly L2Level[],
  side: 0 | 1,
  change: { readonly gone: readonly Json[]; readonly put: readonly L2Level[] },
): L2Level[] {
  const { gone, put } = change;
  const levels = [...held];
  let size = 0;
  let next = 0;
  held.forEach((level, at) => {
    if (gone.includes(at)) return;
    let one = put[next];
    while (one !== undefined && above(one, level, side)) {
      levels[size++] = one;
      one = put[++next];
    }
    if (one?.price === level.price) return;
    // A whole book can name a price twice: the last one counts.
    if (size > 0 && levels[size - 1]?.price === level.price) size -= 1;
    levels[size++] = level;
  });
  for (; next < put.length; next += 1) {
    const one = put[next];
    if (one !== undefined) levels[size++] = one;
  }
  levels.length = size;
  return levels;
}

function unpacked(change: string, unpack: ((base64: string) => string) | null): Json {
  if (unpack === null) throw new Error('an l2 change came packed, and nothing here unpacks it');
  return JSON.parse(unpack(change));
}

/** External: a message is a whole book under `s`, or a change under `u` (plain) or `c` (base64 of raw DEFLATE). */
export function l2Message(data: Json, unpack: ((base64: string) => string) | null): L2Message {
  const message = obj(data, 'l2');
  if (message.s !== undefined) {
    const s = obj(message.s, 'l2 book');
    const levels = arr(s.levels, 'l2 book levels');
    const side = (i: 0 | 1) =>
      sideOf(
        arr(levels[i], 'l2 book side').map((raw) => {
          const level = obj(raw, 'l2 level');
          return levelOf(level.px, level.sz);
        }),
        i,
      );
    const timeMs = int(s.time, 'l2 time');
    if (timeMs < 0) throw new Error('an l2 book has no time');
    return { whole: { coin: str(s.coin, 'l2 coin'), timeMs, asSent: true, sides: [side(0), side(1)] } };
  }
  const plain = message.u === undefined ? unpacked(str(message.c, 'l2 change'), unpack) : message.u;
  const change = obj(plain, 'l2 change');
  return { coin: str(change.c, 'l2 change coin'), change };
}

/**
 * External: `r` names levels by their place in the book before the change; `l` then adds or replaces levels by price.
 * A level that stays is the same object as before, and so is a side the change leaves alone.
 */
export function l2Changed(before: L2Book, change: { [key: string]: Json }): L2Book {
  const timeMs = int(change.t, 'l2 change time');
  // External: asked for a book again, `l2` can send the whole book and then the change that made it, under the same time.
  if (before.asSent && timeMs === before.timeMs) return before;
  if (timeMs < before.timeMs) throw new Error(`an l2 change is older than its book (${timeMs} < ${before.timeMs})`);
  const removed = arr(change.r, 'l2 removals');
  const put = arr(change.l, 'l2 levels');
  const side = (i: 0 | 1): readonly L2Level[] => {
    const held = before.sides[i];
    const gone = arr(removed[i], 'l2 side removals');
    for (const at of gone) int(at, 'l2 removal');
    for (const at of gone) if (held[Number(at)] === undefined) throw new Error('an l2 change removes a level the book does not hold');
    const rows = arr(put[i], 'l2 side levels');
    if (gone.length === 0 && rows.length === 0 && !before.asSent) return held;
    // Common case: single existing price updated in place with no removals -> clone once and replace directly.
    if (gone.length === 0 && rows.length === 1 && !before.asSent) {
      const row = obj(rows[0], 'l2 level');
      for (let at = 0; at < held.length; at += 1) {
        const known = held[at];
        if (known !== undefined && known.px === row.p) {
          const next = levelOf(row.p, row.s, known);
          if (next === known) return held;
          const copy = held.slice();
          copy[at] = next;
          return copy;
        }
      }
    }
    // The exchange names them in order, so the search for a held price goes on where the last one was found.
    let from = 0;
    const levels = rows.map((raw) => {
      const row = obj(raw, 'l2 level');
      let at = from;
      while (at < held.length && held[at]?.px !== row.p) at += 1;
      if (at < held.length) from = at;
      return levelOf(row.p, row.s, held[at]);
    });
    return walked(held, i, { gone, put: eachOnce(sideOf(levels, i)) });
  };
  return inStep({ coin: before.coin, timeMs, asSent: false, sides: [side(0), side(1)] });
}

/** The book as Hyperliquid's own `l2Book` read answers it, less the count of orders per level, which a change does not carry. */
export function l2BookAnswer(book: L2Book): { [key: string]: Json } {
  const side = (levels: readonly L2Level[]) => levels.map(({ px, sz }) => ({ px, sz }));
  return { coin: book.coin, time: book.timeMs, levels: [side(book.sides[0]), side(book.sides[1])] };
}
