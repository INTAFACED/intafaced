import type { Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
/** For an order the exchange itself works off over time. */
export const UNREAD_OVER_TIME = 'TWAP orders couldn’t be read';
/** The code of a warning that one still trades. It stands on the position's own row too, so it never makes a way out slower. */
export const OVER_TIME = 'next.over_time';
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };
