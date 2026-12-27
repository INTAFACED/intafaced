/** An order of the account in this browser in two lines, as they stand over the desk and on the phone. What stands beside it holds every figure. Null: it needs the whole review. */
import type { Dec, Draft, Market, Outcome, Position, Preview } from '../plug.ts';
import { atStop } from './exits.ts';
import { stopCap, stopNoun } from './stop-words.ts';
import { cmp } from './dec.ts';

/** How a product writes its figures. */
export interface Figures {
  base(market: string): string;
  cash(v: Dec | null | undefined): string;
  makes(v: Dec | null | undefined): string;
  price(v: Dec | null | undefined, m: Market | undefined): string;
  units(v: Dec): string;
}

export interface Brief {
  title: string;
  says: string;
  /** What the button does. */ press: string;
}
/** Whether an order can be said that shortly, as soon as it is asked for: its window has one shape from the first moment on. */
export function isBrief(d: Draft): boolean {
  if (d.do === 'open') return !d.when && !d.closesOnly;
  if (d.do === 'close') return !d.stopTo && !d.targetTo;
  return d.do === 'protect' && d.stop !== 'keep' && d.stop !== 'none' && d.stop !== 'entry' && d.target === 'keep';
}
export function briefOf(
  d: Draft,
  v: Preview,
  m: Market | undefined,
  pos: Position | null,
  { base, cash, makes, price, units }: Figures,
): Brief | null {
  if (!isBrief(d)) return null;
  if (d.do === 'open') {
    if (!v.size || (v.effect !== 'opens' && v.effect !== 'adds')) return null;
    const sum = `${d.kind === 'market' ? 'About ' : ''}${cash(v.value)}`,
      stop = d.stop === 'none' ? (v.exits?.stop ?? null) : d.stop,
      target = d.target === 'none' ? '' : ` · Target ${price(d.target, m)}`;
    return {
      title: `${d.side === 'long' ? 'Buy' : 'Sell'} ${units(v.size)} ${base(d.market)} at ${d.kind === 'market' ? 'market' : price(d.price, m)}`,
      says: `${sum} · ${stop ? `${stopCap(d.side)} ${price(stop, m)}` : 'No ' + stopNoun(d.side)}${target}`,
      press: 'Place order',
    };
  }
  if (d.do === 'close') {
    const whole = cmp(d.share, '1') === 0;
    return {
      title: `Close ${v.size ? units(v.size) + ' ' : ''}${base(d.market)}`,
      says:
        d.kind === 'limit'
          ? `At ${price(d.price, m)}${v.earns ? ` · ${makes(v.earns.amount)} after fees` : ''}`
          : `At about ${price(v.price, m)}${v.earns ? ` · ${makes(v.earns.amount)} after fees` : ''}`,
      press: whole ? 'Close position' : 'Close part',
    };
  }
  if (d.do !== 'protect') return null;
  const makesThere = atStop(v),
    was = v.stood?.stop ?? pos?.stop?.trigger ?? null;
  return {
    title: `${was ? `Move ${stopNoun(pos?.side)} to` : stopCap(pos?.side) + ' at'} ${price(d.stop, m)}`,
    says: [was ? `From ${price(was, m)}` : null, makesThere != null ? `${makes(makesThere)} with fees` : null].filter(Boolean).join(' · '),
    press: 'Save ' + stopNoun(pos?.side),
  };
}

type Accepted = Extract<Outcome, { result: 'accepted' }>;
/** A limit order that stands in the book whole: nothing of it filled yet, and the exchange named it. */
export const isWaiting = (d: Draft, out: Accepted): boolean =>
  (d.do === 'open' || d.do === 'close') && d.kind === 'limit' && cmp(out.filled, '0') === 0 && out.orders.length > 0;
/** All of it went through, and there is nothing to look at but what it became. */
export const isDone = (d: Draft, { size }: Pick<Preview, 'size'>, out: Accepted): boolean =>
  d.do === 'protect'
    ? !!out.protected
    : isWaiting(d, out) ||
      (cmp(out.filled, '0') > 0 && !!size && cmp(out.filled, size) >= 0 && (d.do !== 'open' || d.stop === 'none' || !!out.protected));
/** What an order of the account in this browser became, in the same two lines. */
export function receiptOf(
  d: Draft,
  v: Preview,
  out: Accepted,
  { base, makes, price: priceOf, units }: Figures,
  m?: Market,
): readonly [title: string, says: string] {
  const market = 'market' in d && d.market ? d.market : '',
    price = (p: Dec): string => priceOf(p, m),
    at = out.price ? ' at ' + price(out.price) : '';
  if (isWaiting(d, out))
    return [
      `Order placed: ${d.do === 'open' && d.side === 'short' ? 'sell' : d.do === 'open' ? 'buy' : 'close'} ${v.size ? units(v.size) + ' ' : ''}${base(market)}${'price' in d && d.price ? ' at ' + price(d.price) : ''}`,
      'It waits in Open orders' +
        (d.do !== 'open' ? '' : d.stop === 'none' ? ' · No stop' : ` · ${stopCap(d.side)} ${price(d.stop)} is set when it fills`),
    ];
  if (d.do === 'open')
    return [
      `${d.side === 'long' ? 'Bought' : 'Sold'} ${units(out.filled)} ${base(market)}${at}`,
      d.stop === 'none' ? 'It has no stop.' : `${stopCap(d.side)} ${price(d.stop)} is set`,
    ];
  if (d.do === 'close')
    return [
      `Closed ${units(out.filled)} ${base(market)}${at}`,
      out.left
        ? `${units(out.left.size)} ${base(market)} still open`
        : v.earns
          ? `About ${makes(v.earns.amount)} after fees`
          : 'Nothing is open there any more',
    ];
  return ['Stop saved', d.do === 'protect' && cmp(d.stop, '0') > 0 ? `It stands at ${price(d.stop)}` : ''];
}
