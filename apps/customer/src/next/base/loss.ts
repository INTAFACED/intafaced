import type { Dec, Market, Quote, Side } from '../plug.ts';
import { cmp, div, isDec, min, mul, sub } from './dec.ts';
import { usualStop } from './usual-stop.ts';

// With no position or explicit leverage, start Loss at the same leverage as the desk.
export const LOSS_LEVERAGE = '1';
export const LOSS_SHARES = [
  ['0.5%', '0.005'],
  ['1%', '0.01'],
  ['2%', '0.02'],
] as const;
export const LOSS_QUESTION = 'Risk';
/** Stands where the order's sentence will stand, as long as no amount is there. */
export const LOSS_EMPTY = 'Your loss at the stop loss, fees included.';
export const NO_RANGE = 'Waiting for the day’s price range. You can set a stop yourself.';

/** Half the observed daily range, relative to the mark. Keep the initial offer inside a quarter
 * of initial margin. The order engine checks actual liquidation, including other positions and fees.
 * No drawing candles (floats), invented range or fallback percentage. */
export function lossStop(
  m: Pick<Market, 'priceStep'>,
  q: Pick<Quote, 'mark' | 'high24h' | 'low24h'> | undefined,
  entry: Dec | undefined,
  side: Side,
  leverage: Dec,
): Dec | null {
  if (!q || !entry || !isDec(entry) || cmp(entry, '0') <= 0 || cmp(leverage, '0') <= 0) return null;
  const { high24h: high, low24h: low, mark } = q;
  if (!high || !low || cmp(high, low) <= 0 || cmp(low, '0') <= 0 || cmp(mark, '0') <= 0) return null;
  const share = min(div(sub(high, low), mul(mark, '2', 'ceil'), 'floor'), div('0.25', leverage, 'floor'));
  const first = usualStop(entry, side, share, m.priceStep(entry));
  const at = usualStop(entry, side, share, m.priceStep(first));
  return cmp(at, '0') > 0 && cmp(at, entry) === (side === 'long' ? -1 : 1) ? at : null;
}
