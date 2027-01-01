/** How near a loan on coins is to liquidation, in the words every screen uses. The figures are the exchange's own. */
import type { Dec } from '../plug.ts';
import { cmp, mul, round, sign } from './dec.ts';
import { price } from './format.ts';

/** The price below which the exchange sells of the coin, never lower than it is: "15,909", and "41.27" under a hundred dollars. */
export function liquidationAt(at: Dec): string {
  const [digits, step] = cmp(at, '100') < 0 ? [2, '0.01'] : [0, '1'];
  return price(round(at, digits, 'ceil'), step);
}
/** How far it is until then, never further than it is, and never nothing while there is a way left: "9.9%". */
export function wayLeft(fall: Dec): string {
  const tenths = round(mul(fall, '100', 'floor'), 1, 'floor');
  return `${sign(fall) > 0 && cmp(tenths, '0.1') < 0 ? '0.1' : tenths.replace(/\.0$/, '')}%`;
}
