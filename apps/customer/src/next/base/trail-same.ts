/** Whether two trailing stops are one, and how one is shown. How one is written is in `trail.ts`. */
import type { Dec, Trail } from '../plug.ts';
import { cmp, isDec } from './dec.ts';

export const sameTrail = (a: Trail | null | undefined, b: Trail | null | undefined): boolean =>
  !a || !b ? !a && !b : a.by === b.by && isDec(a.away) && isDec(b.away) && cmp(a.away, b.away) === 0;

/** "2%" or "150". While somebody types, it is empty or no amount yet, and then it stands as they wrote it. */
export const trailShown = ({ by, away }: Trail, money: (x: Dec) => string = (x) => x): string =>
  !away ? '–' : by === 'percent' ? `${away}%` : isDec(away) ? money(away) : away;
