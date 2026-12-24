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

function levelOf(px: Json | undefined, sz: Json | undefined): L2Level {
  if (amt(sz, 'l2 size') <= ZERO) throw new Error('an l2 level has no size');
  return { px: str(px, 'l2 price'), sz: str(sz, 'l2 size'), price: amt(px, 'l2 price') };
}

function inStep(book: L2Book): L2Book {
  const [bids, asks] = book.sides;
  if (bids.length > L2_LEVELS || asks.length > L2_LEVELS) throw new Error(`an l2 side holds more than ${L2_LEVELS} levels`);
  const [bid, ask] = [bids[0], asks[0]];
  if (bid && ask && bid.price >= ask.price) throw new Error('the best l2 bid is not below the best ask');
  return book;
}

const sideOf = (levels: readonly L2Level[], side: 0 | 1): L2Level[] =>
  [...levels].sort((a, b) => (a.price === b.price ? 0 : a.price < b.price === (side === 1) ? -1 : 1));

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

/** External: `r` names levels by their place in the book before the change; `l` then adds or replaces levels by price. */
export function l2Changed(before: L2Book, change: { [key: string]: Json }): L2Book {
  const timeMs = int(change.t, 'l2 change time');
  // External: asked for a book again, `l2` can send the whole book and then the change that made it, under the same time.
  if (before.asSent && timeMs === before.timeMs) return before;
  if (timeMs < before.timeMs) throw new Error(`an l2 change is older than its book (${timeMs} < ${before.timeMs})`);
  const removed = arr(change.r, 'l2 removals');
  const put = arr(change.l, 'l2 levels');
  const side = (i: 0 | 1): L2Level[] => {
    const held = before.sides[i];
    const gone = new Set(arr(removed[i], 'l2 side removals').map((at) => int(at, 'l2 removal')));
    for (const at of gone) if (held[at] === undefined) throw new Error('an l2 change removes a level the book does not hold');
    const levels = new Map(held.filter((_, at) => !gone.has(at)).map((level) => [level.price, level]));
    for (const raw of arr(put[i], 'l2 side levels')) {
      const row = obj(raw, 'l2 level');
      const level = levelOf(row.p, row.s);
      levels.set(level.price, level);
    }
    return sideOf([...levels.values()], i);
  };
  return inStep({ coin: before.coin, timeMs, asSent: false, sides: [side(0), side(1)] });
}

/** The book as Hyperliquid's own `l2Book` read answers it, less the count of orders per level, which a change does not carry. */
export function l2BookAnswer(book: L2Book): { [key: string]: Json } {
  const side = (levels: readonly L2Level[]) => levels.map(({ px, sz }) => ({ px, sz }));
  return { coin: book.coin, time: book.timeMs, levels: [side(book.sides[0]), side(book.sides[1])] };
}
