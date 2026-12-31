import type { Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };
