/**
 * What a person reads before they say yes to moving all their waiting orders. Every engine takes these sentences from here, so that the
 * same line in ⌘K can't promise one thing in one place and another in the next.
 * It is arithmetic and words only: what is true is read by the engine that asks.
 */
import type { Dec } from '../plug';
import { abs, add, cmp, div, mul, sign } from './dec';
import { money, price } from './format';

const usdc = (a: Dec): string => `${money(a).replace(/\.00$/, '')} USDC`;
const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

export interface Named {
  /** "BTC", as the desk calls it. */
  base: string;
  priceStep(at: Dec): Dec;
}
const at = (m: Named, p: Dec): string => price(p, m.priceStep(p));

/** One order that moves. */
export interface MovedOrder {
  side: 'buy' | 'sell';
  size: Dec;
  from: Dec;
  to: Dec;
}
const average = (all: readonly MovedOrder[], of: 'from' | 'to'): Dec => {
  const whole = all.reduce((a, o) => add(a, o.size), '0');
  return sign(whole) > 0
    ? div(
        all.reduce((a, o) => add(a, mul(o.size, o[of], 'half-up')), '0'),
        whole,
        'half-up',
      )
    : (all[0]?.[of] ?? '0');
};
export interface MoveNow {
  moves: readonly MovedOrder[];
  market: Named;
  /** Once all of them fill: what is made at the stops, below zero is lost. Null: that can't be told. */
  ifStop: Dec | null;
  ifStopNow: Dec | null;
  /** How many of them have no stop. */
  bare: number;
}
/** "4 bids, average 44,310 → 44,355. If all fill, your stop costs 240 USDC instead of 198 USDC." */
export function moveSays({ moves, market, ifStop, ifStopNow, bare }: MoveNow): string {
  const side = (which: 'buy' | 'sell'): string | null => {
    const all = moves.filter((o) => o.side === which);
    if (all.length === 0) return null;
    const count = some(all.length, which === 'buy' ? 'bid' : 'ask');
    return `${count}${all.length > 1 ? ', average' : ''} ${at(market, average(all, 'from'))} → ${at(market, average(all, 'to'))}`;
  };
  const each = (a: Dec): string => `${sign(a) < 0 ? 'costs' : 'makes'} ${usdc(abs(a))}`;
  const stop = (): string => {
    if (bare === moves.length) return ` ${bare === 1 ? 'It has' : 'They have'} no stop.`;
    if (bare > 0) return ` ${bare} of them ${bare === 1 ? 'has' : 'have'} no stop.`;
    if (ifStop === null) return '';
    const then = ` If ${moves.length === 1 ? 'it fills' : 'all fill'}, your stop ${each(ifStop)}`;
    if (ifStopNow === null || cmp(ifStopNow, ifStop) === 0) return `${then}.`;
    return sign(ifStopNow) === sign(ifStop) ? `${then} instead of ${usdc(abs(ifStopNow))}.` : `${then}, where now it ${each(ifStopNow)}.`;
  };
  return `${[side('buy'), side('sell')].filter(Boolean).join(' and ')}.${stop()}`;
}
