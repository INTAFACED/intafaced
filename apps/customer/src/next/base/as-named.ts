/** In a file of its own, because only rooms that are fetched later need it. */
import type { Dec } from '../plug.ts';
import { usd } from './cents.ts';
import { places } from './dec.ts';

/** An amount somebody named, every digit of it and none that they didn't say: "$10,000", "$10,000.50". */
export const asNamed = (a: Dec): string => {
  const digits = places(a);
  return usd(a, { places: digits && Math.max(2, digits) });
};
