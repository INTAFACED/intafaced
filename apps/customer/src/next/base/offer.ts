/**
 * How far away a stop is proposed. What the app proposes and what it warns about follow one rule: a stop that would cost more than a tenth of the
 * account is a large loss (`isLarge`), so none like that is offered, and a trade that is large for its account gets a closer one.
 */
import type { Dec } from '../plug.ts';
import { add, cmp, mul } from './dec.ts';

/** More than a tenth of what the trading account is worth. */
export const isLarge = (loss: Dec, equity: Dec): boolean => cmp(mul(loss, '10', 'half-up'), equity) > 0;

const AWAY: readonly Dec[] = ['0.0015', '0.005', '0.01', '0.02', '0.03', '0.05', '0.08', '0.12'];
/** What leaving costs at the most, as a share of the trade. */
const LEAVING = '0.001';
/** A little less than a tenth, so that the price can move for a while without the stop he was offered becoming a large loss. */
const ENOUGH = '12.5';

export interface Weighs {
  /** What the whole trade is worth. */
  readonly value: Dec | null | undefined;
  readonly equity: Dec | null | undefined;
  /** How far the price is from liquidation, as a share. The stop stays in the nearer half of that. */
  readonly room?: Dec | null | undefined;
}
const fits = (share: Dec, { value, equity, room }: Weighs): boolean =>
  (!room || cmp(mul(share, '2', 'half-up'), room) <= 0) &&
  (!value || !equity || cmp(mul(mul(value, add(share, LEAVING), 'ceil'), ENOUGH, 'ceil'), equity) <= 0);

/** The distances to choose from, the nearest first: the last `many` that fit. Never empty: a trade nothing fits gets the nearest there is. */
export function stopsAway(trade: Weighs, many = 5): readonly Dec[] {
  const all = AWAY.filter((share) => fits(share, trade));
  return all.length ? all.slice(-many) : [AWAY[0]!];
}
/** The one that is filled in already: `usual`, or the widest that fits where that is closer. */
export const stopAway = (usual: Dec, trade: Weighs): Dec =>
  stopsAway(trade, AWAY.length).findLast((share) => cmp(share, usual) <= 0) ?? AWAY[0]!;
/** "0.005" is "0.5%", for the button. */
export const percent = (share: Dec | number): string => `${Number((Number(share) * 100).toFixed(2))}%`;
