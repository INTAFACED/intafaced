import type { Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
/** For an order the exchange itself works off over time. */
export const UNREAD_OVER_TIME = 'TWAP orders can’t be read right now. One may be running.';
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };
