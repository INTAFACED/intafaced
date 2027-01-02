/**
 * A stop that follows the price. The exchange itself holds and moves it (`trailsStops`), so nothing of ours has to run for it. Everything that is worked
 * out before it stands counts from where it would begin now: from there it only ever gets better.
 */
import { trailedPrice, trailsStops, type VenueTrail } from '@intafaced/venue-contracts';
import { canonical, type ExitLeg, type VenueMarket, type VenueOrder } from '../../../features/trade/plain';
import type { Dec, Side, Trail } from '../../plug';
import { trailTo } from '../../base/trail';
import { sameTrail, trailShown } from '../../base/trail-same';
import { dec, str, ZERO } from './amounts';
import { hundredths } from '../../base/cents.ts';
import type { Facts } from './facts';
import { shown } from './words';

const HUNDRED = dec('100')!;

/** As the exchange reports it, in the words of this front. Null: it stands still. */
export function trailOf(order: Pick<VenueOrder, 'trigger'>): Trail | null {
  const trail = order.trigger?.trail;
  return trail ? { by: trail.by, away: trail.retracement } : null;
}
/** One exit as it is signed together with an entry. */
export const legWith = (kind: ExitLeg[0], at: Dec, trail?: Trail): ExitLeg =>
  trail ? [kind, canonical(at), { by: trail.by, retracement: canonical(trail.away) }] : [kind, canonical(at)];

export { sameTrail, trailTo };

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
  // Nearer than a hundredth of a percent nobody means it.
  if (trail.by === 'percent' && (away >= HUNDRED || dec(hundredths(trail.away, 'floor')) !== away))
    return no('trade.exit.off_step', 'Set a percent below 100, with two digits after the point at most.');
  if (from === null) return no('trade.no_reference_price', 'The price isn’t known right now, so nothing can follow it.');
  const at = trailBegins(trail, side, from, f.market);
  return at === null
    ? no('trade.exit.not_number', 'That far behind the price there is no price left. Set a shorter distance.')
    : { ok: true, at };
}

/** What an added part's own stop does beside one that follows, where it can't or shouldn't. */
export const stillWords = (guard: string): string => `This ${guard} is fixed. The existing one still trails the price.`;

/** What it does, in one sentence each: how it moves, and who does it. */
export function trailWords(trail: Trail, side: Side, coin: string): string {
  const [best, up] = side === 'long' ? ['highest', 'up'] : ['lowest', 'down'];
  const by = trail.by === 'percent' ? `${trailShown(trail, shown)} behind` : `${trailShown(trail, shown)} away from`;
  return `It trails ${by} the ${best} price ${coin} reaches and only moves ${up}. The exchange moves it, also when INTAFACED is closed or down.`;
}
