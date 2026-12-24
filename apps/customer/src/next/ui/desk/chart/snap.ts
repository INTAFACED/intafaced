import { fromPixel } from '../../../base/dec.ts';
import type { Dec, Market } from '../../../plug.ts';
/** A price for a height in a drawing: always one the market really has. */
export const snapped = (m: Market, value: number): Dec => fromPixel(value, m.priceStep(value.toFixed(10)));
