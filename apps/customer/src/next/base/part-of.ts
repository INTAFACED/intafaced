/** An amount somebody typed to close, as the share of the trade that closes exactly those coins. A close only ever carries a share. */
import type { Dec } from '../plug.ts';
import { cmp, div, toStep } from './dec.ts';

/**
 * `price`: what one coin costs where the amount is in dollars, and "1" where it counts coins. Dollars are rounded down to whole steps of the market.
 * The share is rounded up, by less than any step: taken from the same trade and rounded down to its steps, it is the amount again. `over`: that is
 * more than is open, and nobody makes it smaller by himself. `step`: less than one step.
 */
export function partOf(open: Dec, amount: Dec, price: Dec, step: Dec): { share: Dec } | { not: 'over' | 'step' } {
  const coins = div(amount, price, 'floor');
  if (cmp(coins, open) > 0) return { not: 'over' };
  if (cmp(coins, open) === 0) return { share: '1' };
  const size = toStep(coins, step, 'floor');
  return cmp(size, '0') > 0 ? { share: div(size, open, 'ceil') } : { not: 'step' };
}
