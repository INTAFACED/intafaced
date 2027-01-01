/**
 * Sentences about what a person already has: an order that waits ("move my buy order to 60,000") and a trade that is open ("double my position"). Read as a
 * new trade, the first would buy a second time. Which order or trade is meant is asked where there are several, and the size is the one that stands there.
 */
import type { Draft, Order, Position } from '../../plug.ts';
import { price } from '../format.ts';
import { orderEditProblem } from '../order-edit.ts';
import { label, type Shelf } from './markets.ts';
import { make } from './newer-lines.ts';
import { list, val, type Row, type Seen } from './rows.ts';
import { marketBy } from './typed.ts';
import { whichOf } from './which.ts';
import { amountOf } from './words.ts';

const COIN = String.raw`([a-z][\w:]*)`,
  KIND = '(buy|sell|bid|ask|long|short)',
  MOVES = new RegExp(
    String.raw`^(?:(?:please|can you) )?(?:(?:move|change|raise|lower|edit|modify|update|shift|adjust) (?:(?:my|the|that|this) )?|(?:put|set|bring) (?:my|the|that|this) )(?:(?:open|waiting|resting) )?(?:(?!(?:buy|sell|bid|ask|long|short|limit|order|open|stop|sl|tp|loss|profit|trailing|price|entry|target|take)\b)${COIN} )?(?:${KIND} )?(?:limit )?(?:orders?|limit|(bid|ask))(?: (?:for|on|in|of) (?:my )?${COIN})?(?: price)?(?: (?:up|down))? (?:to|at) \$?(\d[\d.,]*k?)$`,
  );
const plainly = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');

/** It changes an order that waits, and is no new one. */
export const changesOrder = (text: string): boolean => MOVES.test(plainly(text));
/** One that waits at its own price, as a person placed it. The account calls each of these an entry, and only a stop or a target something else. */
const waits = (o: Order): boolean =>
  o.kind === 'limit' && !!o.price && o.role !== 'stop' && o.role !== 'target' && !o.trigger && !o.waitsFor;

export function orderLine(s: Seen, names: Shelf, text: string): Row | null {
  const said = MOVES.exec(plainly(text));
  if (!said) return null;
  const word = said[1] ?? said[4],
    kind = said[2] ?? said[3],
    side = !kind ? null : /buy|bid|long/.test(kind) ? 'buy' : 'sell',
    title = `Move ${side ? `your ${side} order` : 'your order'}`,
    off = (words: string, next: readonly string[] = [], of: readonly string[] = []): Row =>
      make('order-to', title, '', words, words, { next, of });
  const read = s.plug.orders.read(),
    all = val(read);
  if (!all) return off(read.is === 'loading' ? 'Your orders are still being read.' : 'Your orders can’t be read right now.');
  const m = word ? marketBy(s, names, word) : null,
    at = amountOf(said[5]!.replace(/[.,]+$/, ''));
  if (word && !m) return off(`I don’t know “${word}”.`);
  if (!at) return off('That isn’t a price.');
  const base = (o: Order): string => names.by.get(o.market)?.base ?? o.market,
    mine = all.filter((o) => waits(o) && (!side || o.side === side) && (!m || o.market === m.id || base(o) === m.base)),
    [one] = mine;
  // By an older reading none is there, and one may have been placed since.
  if (!one && read.is !== 'known') return off('Your orders are being checked. Try again in a moment.');
  if (!one) return off(`You have no ${[m?.base, side].filter(Boolean).join(' ')}${m || side ? ' ' : ''}order that waits.`);
  if (mine.length > 1) {
    // One line for each that can be told from the others by its coin and its side.
    const lines = [...new Set(mine.map((o) => `move my ${base(o).toLowerCase()} ${o.side} order to ${said[5]}`))];
    return off(
      lines.length > 1 ? 'Which order?' : `You have ${mine.length} of them. Open the one you mean.`,
      lines.length > 1 ? lines.slice(0, 5) : [],
      [...new Set(mine.map((o) => o.market))],
    );
  }
  const on = names.by.get(one.market),
    p = (x: string): string => price(x, on?.priceStep(x) ?? '0.01'),
    draft: Draft = { do: 'change order', orderId: one.id, price: at },
    problem =
      orderEditProblem(s.plug.orders.read(), one) ??
      s.plug.preview(draft).problems.find((x) => x.weight === 'stops' && !x.reading)?.words ??
      null;
  return make(
    'order-to',
    `Move your ${on ? label(on, names.by) : one.market} ${one.side} order to ${p(at)}`,
    `${one.size} ${base(one)}, now at ${p(one.price!)}`,
    problem,
    `${one.id}|${at}`,
    { of: [one.market], ...(problem ? {} : { acts: [{ id: 'review', title: 'Review', do: { to: 'review', draft } }] }) },
  );
}

const TRADE = '(?:position|trade|(long|short))',
  DOUBLES = new RegExp(String.raw`^(?:please )?double (?:(?:up )?(?:on )?)?(?:my |the )?(?:(?:${COIN} )??(?:${TRADE}|it)|${COIN})?$`),
  ADDS = new RegExp(
    String.raw`^(?:please )?add (?:(\$?\d[\d.,]*k?(?: ?(?:usdc?|dollars?|bucks|(?!(?:margin|stop|sl|target|tp|leverage|x|percent)\b)[a-z]+))?) )?(?:more )?to (?:my |the )?(?:${COIN} )??${TRADE}$`,
  );
interface Added {
  /** The coin that was named, as it was typed. */
  readonly word: string | undefined;
  readonly twice: boolean;
  readonly much: string | undefined;
  /** "My short": only a trade on that side is meant, and never the other one. */
  readonly side: 'long' | 'short' | undefined;
}
function added(text: string): Added | null {
  const t = plainly(text),
    twice = DOUBLES.exec(t),
    more = twice ? null : ADDS.exec(t);
  return twice
    ? { word: twice[1] ?? twice[3], twice: true, much: undefined, side: twice[2] as Added['side'] }
    : more
      ? { word: more[2], twice: false, much: more[1], side: more[3] as Added['side'] }
      : null;
}
/** It speaks of a trade that is open, and wants it larger. */
export const growsTrade = (text: string): boolean => added(text) !== null;
const heldBy = (s: Seen, names: Shelf, { word, side }: Added): Position | undefined => {
  const open = list(s.plug.positions).filter((x) => !side || x.side === side),
    m = word ? marketBy(s, names, word) : null;
  if (word && !m) return undefined;
  return m
    ? open.find((x) => x.market === m.id || names.by.get(x.market)?.base === m.base)
    : (open.find((x) => x.market === s.here) ?? (open.length === 1 ? open[0] : undefined));
};
/** "Double my position", "add $500 to my eth long": the line of the trade that is meant, which is then read like any other. Null: it says something else. */
export function addsTo(s: Seen, names: Shelf, text: string): string | null {
  const a = added(text),
    held = a && heldBy(s, names, a);
  if (!held) return null;
  const base = (names.by.get(held.market)?.base ?? held.market).toLowerCase(),
    unit = /[a-z]+$/.exec(a.much?.replace(/^(\$?[\d.,]+)k$/, '$1') ?? '')?.[0];
  // Money, or the coin itself. Any other word after the number is about something else, such as the margin behind the trade.
  if (unit && unit !== base && !/^(?:usdc?|dollars?|bucks)$/.test(unit)) return null;
  return `${held.side} ${base}${a.twice ? ` ${held.size} ${base}` : a.much ? ` ${a.much}` : ''}`;
}
/** The same where it isn't clear which trade is meant, or there is none. */
export function addLine(s: Seen, names: Shelf, text: string): Row | null {
  const a = added(text);
  if (!a || heldBy(s, names, a)) return null;
  const all = val(s.plug.positions.read()),
    open = all?.filter((x) => !a.side || x.side === a.side),
    m = a.word ? marketBy(s, names, a.word) : null,
    off = (words: string, next: readonly string[] = []): Row =>
      make('add-to', a.twice ? 'Double a trade' : 'Add to a trade', '', words, words, { next });
  if (a.word && !m) return null;
  if (!open) return off('Your trades can’t be read right now.');
  if (m)
    return off(
      `You have no ${m.base} ${a.side ?? 'trade'} open.`,
      (a.side ? [a.side] : ['long', 'short']).map((x) => `${x} ${m.base.toLowerCase()} `),
    );
  if (!open.length) return off(`You have no ${a.side ?? 'trade'} open.`);
  const which = whichOf(
    'Which trade?',
    open.map((p) => {
      const base = (names.by.get(p.market)?.base ?? p.market).toLowerCase();
      return a.twice ? `double my ${base}` : `add ${a.much ? `${a.much} ` : ''}to my ${base} ${p.side}`;
    }),
  );
  return off(which.words, which.next);
}
