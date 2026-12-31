/** The limit for 24 hours, where it lets less go than somebody has. It is said beside "You can spend", in the same words everywhere. */
import { isZero } from './dec.ts';
import type { Dec } from '../plug.ts';

/** `shown`: that amount as the screen writes it. */
export const limitSays = (today: Dec, shown: string): string =>
  isZero(today)
    ? 'None of it can be paid right now: your limit for 24 hours is used up.'
    : `${shown} of it can be paid now. Your limit for 24 hours keeps the rest.`;
/** The same where one line has to do. */
export const limitShort = (today: Dec, shown: string): string =>
  isZero(today) ? 'Your 24-hour limit is used up for now' : `Your 24-hour limit lets ${shown} go now`;
