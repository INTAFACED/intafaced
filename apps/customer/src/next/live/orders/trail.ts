/**
 * A stop that follows the price. The exchange itself holds and moves it (`trailsStops`), so nothing of ours has to run for it. Everything that is worked
 * out before it stands counts from where it would begin now: from there it only ever gets better.
 */
import { trailedPrice, trailsStops, type VenueTrail } from '@intafaced/venue-contracts';
import { canonical, type ExitLeg, type VenueMarket, type VenueOrder } from '../../../features/trade/plain';
import type { Dec, Side, Trail } from '../../plug';
import { compare, dec, str, sub, ZERO, type Scaled } from './amounts';
import type { Facts } from './facts';
import { shown } from './words';

const HUNDRED = dec('100')!;
/** Percents are asked for in hundredths: nearer than that nobody means it. */
const PERCENT_STEP = dec('0.01')!;

/** As the exchange reports it, in the words of this front. Null: it stands still. */
export function trailOf(order: Pick<VenueOrder, 'trigger'>): Trail | null {
  const trail = order.trigger?.trail;
  return trail ? { by: trail.by, away: trail.retracement } : null;
}
/** One exit as it is signed together with an entry. */
export const legWith = (kind: ExitLeg[0], at: Dec, trail?: Trail): ExitLeg =>
  trail ? [kind, canonical(at), { by: trail.by, retracement: canonical(trail.away) }] : [kind, canonical(at)];

export const sameTrail = (a: Trail | null | undefined, b: Trail | null | undefined): boolean =>
  !a || !b ? !a && !b : a.by === b.by && dec(a.away) === dec(b.away);

/** "2%" or "150". */
export const trailShown = ({ by, away }: Trail): string => `${shown(away)}${by === 'percent' ? '%' : ''}`;

type Begins = { readonly ok: true; readonly at: Dec } | { readonly ok: false; readonly code: string; readonly words: string };

/** Where it would begin, with this as the best price it has seen. The one sum of the exchange, so what is shown is what comes. */
export function trailBegins(trail: Trail, side: Side, from: Dec, market: Pick<VenueMarket, 'tickSize'>): Dec | null {
  const [away, best, tick] = [dec(trail.away), dec(from), dec(market.tickSize)];
  if (away === null || away <= ZERO || best === null || best <= ZERO || tick === null) return null;
  if (trail.by === 'percent' && away >= HUNDRED) return null;
  const asked: VenueTrail = { by: trail.by, retracement: away };
  const at = trailedPrice({ side: side === 'long' ? 'sell' : 'buy', trail: asked, best, tick });
  return at > ZERO ? str(at) : null;
}

export function beginTrail(trail: Trail, side: Side, from: Dec | null, f: Pick<Facts, 'status' | 'market'>): Begins {
  const no = (code: string, words: string) => ({ ok: false, code, words }) as const;
  if (!trailsStops({ trailsStops: f.status.trailsStops === true ? true : undefined }))
    return no('next.trail_not_offered', 'The exchange can’t let a stop follow the price here. Set it as a price.');
  const away = dec(trail.away);
  if (away === null || away <= ZERO) return no('trade.exit.not_number', 'Say how far behind the price it should follow, above zero.');
  if (trail.by === 'percent' && (away >= HUNDRED || away % PERCENT_STEP !== ZERO))
    return no('trade.exit.off_step', 'Set a percent below 100, with two digits after the point at most.');
  if (from === null) return no('trade.no_reference_price', 'The price isn’t known right now, so nothing can follow it.');
  const at = trailBegins(trail, side, from, f.market);
  return at === null
    ? no('trade.exit.not_number', 'That far behind the price there is no price left. Set a shorter distance.')
    : { ok: true, at };
}

/** The distance that puts a stop here, in the unit it follows by already, for somebody who drags it on the chart. Null: it isn't behind the price. */
export function trailTo(was: Trail, side: Side, from: Dec, to: Dec): Trail | null {
  const [best, at] = [dec(from), dec(to)];
  if (best === null || at === null || best <= ZERO) return null;
  const away: Scaled = side === 'long' ? sub(best, at) : sub(at, best);
  if (compare(away, ZERO) <= 0) return null;
  if (was.by === 'price') return { by: 'price', away: str(away) };
  const steps = (away * 10_000n + best / 2n) / best;
  return steps <= 0n || steps >= 10_000n ? null : { by: 'percent', away: str(steps * PERCENT_STEP) };
}

/** What it does, in one sentence each: how it moves, and who does it. */
export function trailWords(trail: Trail, side: Side, coin: string): string {
  const [best, up] = side === 'long' ? ['highest', 'up'] : ['lowest', 'down'];
  const by = trail.by === 'percent' ? `${trailShown(trail)} behind` : `${trailShown(trail)} away from`;
  return `It follows ${by} the ${best} price ${coin} reaches and only ever moves ${up}. The exchange moves it, so it goes on when INTAFACED is closed or down.`;
}
