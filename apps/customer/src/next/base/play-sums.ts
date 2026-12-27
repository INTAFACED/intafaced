/** What the account in this browser pays for a trade, counted once for the desk and the phone. */
import type { Dec, Draft, Market, Preview, Side } from '../plug.ts';
import { cmp, mul, round, sub, toStep } from './dec.ts';

const minus = (a: Dec) => (cmp(a, '0') < 0 ? '0' : a);
/** Both fees of a trade that got in and out at these two prices and made this, and the part of them the way out costs. */
export function feesOf(v: Pick<Preview, 'size' | 'price' | 'fee'>, side: Side, exit: Dec, made: Dec): { both: Dec; out: Dec } | null {
  if (!v.size || !v.price || v.fee == null) return null;
  const move = side === 'long' ? sub(exit, v.price) : sub(v.price, exit),
    both = round(minus(sub(mul(v.size, move, 'half-up'), made)), 2, 'half-up'),
    into = round(v.fee, 2, 'ceil');
  return { both, out: minus(sub(both, into)) };
}

/** Where whoever has nothing yet begins. */
export const FIRST_MARKET = 'BTC-PERP';
/** The order that the desk and the phone begin with: $500 at the price of now, and its stop two percent under it. Nothing is sent before its review. */
export function firstOrder(m: Market, mark: Dec): Draft {
  const stop = mul(mark, '0.98', 'half-up');
  return {
    do: 'open',
    market: m.id,
    side: 'long',
    kind: 'market',
    size: { in: 'quote', amount: '500' },
    leverage: '1',
    stop: toStep(stop, m.priceStep(stop), 'half-up'),
    target: 'none',
  };
}
