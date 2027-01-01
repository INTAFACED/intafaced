import { size } from './format.ts';
import { max, sign, sub } from './dec.ts';
import type { OverTime, Plug, Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
/** For an order the exchange itself works off over time. */
export const UNREAD_OVER_TIME = 'TWAP orders couldn’t be read';
/** The code of a warning that one still trades. It stands on the position's own row too, so it never makes a way out slower. */
export const OVER_TIME = 'next.over_time';
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };

/** A replay or somebody else's account must never inherit the signed-in person's schedules. */
export const ownTwaps = (plug: Plug) => (plug.replayAt === undefined && !plug.borrowed ? plug.overTime : undefined);

/** Maximum still able to trade. Without progress the full amount is a bound, never a claim that nothing filled. */
export const twapLeft = (one: OverTime) => (one.filled === null ? one.size : max('0', sub(one.size, one.filled)));

export const workingTwap = (one: OverTime) => sign(twapLeft(one)) > 0;

export const twapSize = (amount: string) => size(amount, amount);
