import type { Change, Dec } from '../plug.ts';
import { add, round } from './dec.ts';

/** What a span of time made, in cents: trades, coins, funding and fees together. What was added or taken out is no gain and no loss. */
export const madeBy = (c: Change): Dec => round(add(c.trading, c.coins, c.funding, c.fees), 2, 'half-up');
