/** An hour or a length of time in words. Apart from `reviews.ts`: the desk says it in its first picture, and the review's sentences come later. */
import type { Time } from '../plug';
import { clock } from './format';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const said = (parts: readonly (string | false | 0)[]): string => parts.filter(Boolean).join(' ');

/** "18:30" today and "tomorrow 06:00" after it, on the person's own clock. */
export function moment(at: Time, now: Time): string {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const next = new Date(midnight);
  next.setHours(24, 0, 0, 0);
  const time = clock(at).slice(0, 5);
  if (at < midnight.getTime()) return time;
  return at < next.getTime() ? `tomorrow ${time}` : `in ${lasting(at - now)}`;
}
/** "19 h 6 min", never shorter than it is. */
export function lasting(ms: number): string {
  const all = Math.max(1, Math.ceil(ms / MINUTE));
  const [h, m] = [Math.floor(all / 60), all % 60];
  return said([h && `${h} h`, m && `${m} min`]);
}
