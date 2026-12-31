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
import { amountOf } from './words.ts';

const COIN = String.raw`([a-z][\w:]*)`,
  KIND = '(buy|sell|bid|ask|long|short)',
  MOVES = new RegExp(
    String.raw`^(?:(?:please|can you) )?(?:(?:move|change|raise|lower|edit|modify|update|shift|adjust) (?:(?:my|the|that|this) )?|(?:put|set|bring) (?:my|the|that|this) )(?:(?:open|waiting|resting) )?(?:(?!(?:buy|sell|bid|ask|long|short|limit|order|open|stop|price|entry|target|take)\b)${COIN} )?(?:${KIND} )?(?:limit )?(?:orders?|limit|(bid|ask))(?: (?:for|on|in|of) (?:my )?${COIN})?(?: price)?(?: (?:up|down))? (?:to|at) \$?(\d[\d.,]*k?)$`,
  );
const plainly = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');

/** It changes an order that waits, and is no new one. */
export const changesOrder = (text: string): boolean => MOVES.test(plainly(text));
/** One that waits at its own price, as a person placed it. */
const waits = (o: Order): boolean => o.kind === 'limit' && !!o.price && !o.role && !o.trigger && !o.waitsFor;

export function orderLine(s: Seen, names: Shelf, text: string): Row | null {
  const said = MOVES.exec(plainly(text));
  if (!said) return null;
  const word = said[1] ?? said[4],
    kind = said[2] ?? said[3],
    side = !kind ? null : /buy|bid|long/.test(kind) ? 'buy' : 'sell',
    title = `Move ${side ? `your ${side} order` : 'your order'}`,
    off = (words: string, next: readonly string[] = [], of: readonly string[] = []): Row =>
      make('order-to', title, '', words, words, { next, of });
  const all = val(s.plug.orders.read());
  if (!all) return off('Your orders can’t be read right now.');
  const m = word ? marketBy(s, names, word) : null,
    at = amountOf(said[5]!.replace(/[.,]+$/, ''));
  if (word && !m) return off(`I don’t know “${word}”.`);
  if (!at) return off('That isn’t a price.');
  const base = (o: Order): string => names.by.get(o.market)?.base ?? o.market,
    mine = all.filter((o) => waits(o) && (!side || o.side === side) && (!m || o.market === m.id || base(o) === m.base)),
    [one] = mine;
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

const TRADE = '(?:position|trade|long|short)',
  DOUBLES = new RegExp(String.raw`^(?:please )?double (?:(?:up )?(?:on )?)?(?:my |the )?(?:${COIN} )??(?:${TRADE}|it)?$`),
  ADDS = new RegExp(
    String.raw`^(?:please )?add (?:(\$?\d[\d.,]*k?(?: ?(?:usdc?|dollars?|bucks|[a-z]+))?) )?(?:more )?to (?:my |the )?(?:${COIN} )??${TRADE}$`,
  );
/** "Double my position", "add $500 to my eth long": the line of the trade that is meant, which is then read like any other. Null: it says something else. */
export function addsTo(s: Seen, names: Shelf, text: string): string | null {
  const t = plainly(text),
    twice = DOUBLES.exec(t),
    more = twice ? null : ADDS.exec(t);
  if (!twice && !more) return null;
  const word = twice ? twice[1] : more![2],
    m = word ? marketBy(s, names, word) : null,
    open: readonly Position[] = list(s.plug.positions),
    held = m
      ? open.find((x) => x.market === m.id || names.by.get(x.market)?.base === m.base)
      : (open.find((x) => x.market === s.here) ?? (open.length === 1 ? open[0] : undefined));
  if (!held || (word && !m)) return null;
  const base = (names.by.get(held.market)?.base ?? held.market).toLowerCase();
  return `${held.side} ${base}${twice ? ` ${held.size} ${base}` : more![1] ? ` ${more![1]}` : ''}`;
}
