/** An order of the account in this browser in two lines, as they stand over the desk. The order box beside it holds every figure. Null: it needs the whole review. */
import type { Draft, Market, Position, Preview } from '../../../plug';
import { atStop } from '../../../base/exits';
import { stopCap, stopNoun } from '../../../base/stop-words';
import { cmp } from '../../../base/dec';
import { base, cash, makes, price, units } from '../core';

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
export function briefOf(d: Draft, v: Preview, m: Market | undefined, pos: Position | null): Brief | null {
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
