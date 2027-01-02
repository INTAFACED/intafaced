/**
 * What the trades make or lose from now if their stops fill: the one sum behind the desk's "If every stop fills", "How much can I lose" and "Am I safe?"
 * in Search, and the row of each stop. Each trade counts in the cents its own line shows, so a total is always what stands under each other.
 */
import { atRate } from './aside.ts';
import { noBetter } from './cents.ts';
import { several } from './cover.ts';
import { add, mul, neg, sub } from './dec.ts';
import { stopRisk } from './held-now.ts';
import type { Danger, Dec, Known, Position } from '../plug.ts';

export interface AtStops {
  /** In the trade's own dollars, to the last digit. Below zero is a loss. */
  readonly own: Dec;
  /** In dollars and whole cents. Null: the rate of its dollar isn't known. */
  readonly makes: Dec | null;
  /** The fee for closing is in it. */
  readonly fees: boolean;
}
/** Null: its stops don't close all of it for sure, or nobody can say what that costs. `rate`: what one of the dollars it counts in is worth (`rateOf`). */
export function atStops(p: Position, dangers: Known<readonly Danger[]> | undefined, rate: Dec | null): AtStops | null {
  const risk = stopRisk(p, dangers),
    stop = p.stop;
  if (risk.is !== 'whole' || !stop) return null;
  const as = (own: Dec, fees: boolean): AtStops => {
    const there = atRate(own, rate);
    return { own, makes: there && noBetter(there), fees };
  };
  // The engine's own cost counts every stop of it. It can differ from that of the nearest one alone.
  const cost = dangers?.is === 'known' ? dangers.value.find((d) => !d.draft && d.kind === 'stop' && d.market === p.market)?.cost : null,
    ahead = cost != null ? neg(cost) : stop.ahead;
  if (ahead != null) return as(ahead, true);
  // Without a fee the price alone is a useful estimate, as long as whoever shows it says that the fee is missing.
  if (stop.open != null) return as(sub(stop.open, p.profit), false);
  if (several(p)) return null;
  return as(mul(sub(stop.trigger, p.mark), p.side === 'long' ? p.size : neg(p.size), 'half-up'), false);
}
/** All of them together. Null: one isn't known, and then there is no sum. `beforeFees`: one without its fee counts too, and the words say so. */
export const allAtStops = (each: readonly (AtStops | null)[], beforeFees = false): Dec | null =>
  each.reduce<Dec | null>((sum, one) => (sum === null || !one?.makes || !(one.fees || beforeFees) ? null : add(sum, one.makes)), '0');
