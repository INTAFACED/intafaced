/** A stop that follows the price, in words and in what a screen draws before the engine has answered. The exchange holds and moves it. */
import { hundredths } from './cents.ts';
import type { Dec, Draft, Exit, Live, Preview, Side, Trail } from '../plug.ts';
import { still } from './still.ts';
import { cmp, div, isDec, mul, sub, toStep } from './dec.ts';

/** What a screen offers to choose from, in percent. */
export const TRAILS = ['1', '2', '3', '5'] as const;
export const FIRST_TRAIL: Trail = { by: 'percent', away: '2' };

const good = (x: Dec | null | undefined): x is Dec => !!x && isDec(x) && cmp(x, '0') > 0;
export const validTrail = ({ by, away }: Trail): boolean => good(away) && (by === 'price' || cmp(away, '100') < 0);
export const sameTrail = (a: Trail | null | undefined, b: Trail | null | undefined): boolean =>
  !a || !b ? !a && !b : a.by === b.by && isDec(a.away) && isDec(b.away) && cmp(a.away, b.away) === 0;

/** "2%" or "150". While somebody types, it is empty or no amount yet, and then it stands as they wrote it. */
export const trailShown = ({ by, away }: Trail, money: (x: Dec) => string = (x) => x): string =>
  by === 'percent' ? `${away}%` : isDec(away) ? money(away) : away || '–';
/** "2% behind the highest price since", beside "Follows". */
export const trailBehind = (trail: Trail, side: Side | 'coin' | null | undefined, money?: (x: Dec) => string): string =>
  `${trailShown(trail, money)} ${side === 'short' ? 'above the lowest' : 'below the highest'} price since`;

/** The two ways a stop stands, where a screen says them in words. */
export const TRAIL_WAYS = [
  ['price', 'Fixed price'],
  ['follows', 'Trailing'],
] as const;
export const trailLabel = (side: Side | undefined): string => (side === 'short' ? 'Distance above the low' : 'Distance below the high');

/** Where it begins, for the picture while somebody types. What is sent and signed the engine works out itself. Null: nowhere. */
export function trailStart(trail: Trail, side: Side, from: Dec | null | undefined, step: (price: Dec) => Dec): Dec | null {
  if (!good(from) || !validTrail(trail)) return null;
  const away = trail.by === 'price' ? trail.away : div(mul(from, trail.away, 'ceil'), '100', 'ceil');
  const at = side === 'long' ? sub(from, away) : sub(from, `-${away}`);
  if (cmp(at, '0') <= 0) return null;
  const on = toStep(at, step(at), side === 'long' ? 'floor' : 'ceil');
  return cmp(on, '0') > 0 ? on : null;
}

/** The distance that puts a stop at this price, in the unit it follows by already. Null: that isn't behind the price. */
export function trailTo(was: Trail, side: Side, now: Dec, to: Dec): Trail | null {
  if (!good(now) || !good(to)) return null;
  const away = side === 'long' ? sub(now, to) : sub(to, now);
  if (cmp(away, '0') <= 0) return null;
  if (was.by === 'price') return { by: 'price', away };
  const share = hundredths(mul(div(away, now, 'half-up'), '100', 'half-up'), 'half-up');
  return cmp(share, '0') > 0 && cmp(share, '100') < 0 ? { by: 'percent', away: share } : null;
}

/** A plug that doesn't say: nothing is offered. */
export const NO_TRAILS: Live<boolean> = still<boolean>({ is: 'known', value: false, at: 0 });

type Trade = { readonly market: string; readonly side: Side; readonly mark: Dec; readonly stop: Pick<Exit, 'trail'> | null };
/** A stop that somebody pulls to another price. One that follows goes on following, from there. */
export function pulledTo({ market, side, mark, stop }: Trade, to: Dec): Extract<Draft, { do: 'protect' }> {
  const trail = stop?.trail ? trailTo(stop.trail, side, mark, to) : null;
  return { do: 'protect', market, stop: to, target: 'keep', ...(trail ? { trail } : {}) };
}

/** The same distance, counted in the other way. */
export function trailIn(by: Trail['by'], was: Trail, side: Side, from: Dec | null | undefined, at: Dec | null): Trail {
  if (was.by === by) return was;
  return (good(from) && at && trailTo({ by, away: was.away }, side, from, at)) || { by, away: by === 'percent' ? FIRST_TRAIL.away : '' };
}

/** The draft with the price at which its stop really begins, once the engine has said it. Every screen shows that one. */
export function begun<D extends Draft>(d: D, v: Pick<Preview, 'exits' | 'ownAt' | 'trail'> | null | undefined): D {
  if ((d.do !== 'open' && d.do !== 'protect') || !d.trail) return d;
  const at = v?.ownAt?.stop ?? v?.exits?.stop;
  return at ? { ...d, stop: at } : d;
}
