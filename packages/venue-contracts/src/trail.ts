import { add, compare, div, formatAmount, max, min, mul, parseAmount, SCALE, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueDescriptor, UserVenueOrderTrigger, VenueTrail } from './user-venue.js';

/**
 * External: a trailing stop, as Hyperliquid describes its own (its "Trailing stops" page, read 31 Dec 2026). The exchange holds it and moves it:
 * its trigger follows the best mark price since it began (the highest for a sell, the lowest for a buy), a fixed distance or a percentage behind it, and
 * never goes back. Nothing of ours has to run for it.
 */
export function trailsStops(venue: Pick<UserVenueDescriptor, 'trailsStops'>): boolean {
  return venue.trailsStops === true;
}

const HUNDRED = parseAmount('100');
/** External: a price is whole, or has at most 5 significant figures and is no finer than the market's step (Hyperliquid's tick-size page). */
const SIGNIFICANT_FIGURES = 5;

type Side = 'buy' | 'sell';

function onPriceRule(price: Amount, tick: Amount, toward: 'up' | 'down'): Amount {
  if (price <= ZERO) return ZERO;
  const finest = 10n ** BigInt(Math.max(0, price.toString().length - SIGNIFICANT_FIGURES));
  const asked = finest > tick ? finest : tick;
  const step = asked > SCALE ? SCALE : asked;
  if (step <= ZERO) return price;
  return toward === 'up' ? ((price + step - 1n) / step) * step : (price / step) * step;
}

interface TrailedFrom {
  readonly side: Side;
  readonly trail: VenueTrail;
  /** The best mark price since it began. */
  readonly best: Amount;
  readonly tick: Amount;
}

/** Where a trail puts its stop below (a sell) or above (a buy) the best price it has seen. Never nearer than asked. Zero: it would lie at or below 0. */
export function trailedPrice({ side, trail: { by, retracement }, best, tick }: TrailedFrom): Amount {
  const away = by === 'price' ? retracement : div(mul(best, retracement, 'ceil'), HUNDRED, 'ceil');
  return side === 'sell' ? onPriceRule(sub(best, away), tick, 'down') : onPriceRule(add(best, away), tick, 'up');
}

export interface Trailed {
  readonly trail: VenueTrail;
  /** Where it goes off now. */
  readonly trigger: Amount;
  /** The worst price its market order may take, as far beyond the trigger as it was when it was signed. */
  readonly worst: Amount;
}

interface Standing {
  readonly side: Side;
  readonly trail: VenueTrail;
  readonly trigger: Amount;
  readonly worst: Amount;
  readonly mark: Amount;
  readonly tick: Amount;
}

function at({ side, trail, trigger, worst, tick }: Standing, best: Amount): Trailed | null {
  const next = trailedPrice({ side, trail, best, tick });
  if (next <= ZERO || trigger <= ZERO) return null;
  const bound = onPriceRule(div(mul(worst, next), trigger), tick, side === 'sell' ? 'up' : 'down');
  // Rounded toward the trigger, and never past it: at the finest step a bound can only meet it.
  return {
    trail: { ...trail, watermark: best },
    trigger: next,
    worst: side === 'sell' ? min(bound, next) : max(bound, next),
  };
}

/** From the price of now on. Null: that far behind there is no price. */
export const trailFrom = (standing: Standing): Trailed | null => at(standing, standing.mark);

/** What a new mark price does to it. Null: nothing, because the price didn't get better or the stop is where it belongs already. */
export function trailOn(standing: Standing): Trailed | null {
  const { side, trail, trigger, mark } = standing;
  const best = trail.watermark ?? null;
  if (best !== null && (side === 'sell' ? compare(mark, best) <= 0 : compare(mark, best) >= 0)) return null;
  const next = at(standing, mark);
  if (next === null) return null;
  return (side === 'sell' ? compare(next.trigger, trigger) > 0 : compare(next.trigger, trigger) < 0) ? next : null;
}

const TRAIL_BY: ReadonlySet<unknown> = new Set(['price', 'percent']);

/** What is wrong with an order that asks its stop to follow the price. Null: nothing, or it doesn't ask. */
export function trailProblem(order: Pick<PlaceUserOrderIntent, 'trigger' | 'reduceOnly' | 'type'>): string | null {
  const trail = order.trigger?.trail;
  if (trail == null) return null;
  if (!order.reduceOnly || order.trigger?.role !== 'stop_loss') return 'only a stop loss follows the price';
  if (order.type !== 'market') return 'a stop that follows the price closes at the market';
  if (order.trigger.source !== 'mark') return 'a stop follows the mark price';
  if (!TRAIL_BY.has(trail.by)) return 'a stop follows by a price or a percent';
  if (typeof trail.retracement !== 'bigint' || trail.retracement <= ZERO) return 'the distance a stop follows at is above zero';
  if (trail.by === 'percent' && trail.retracement >= HUNDRED) return 'a stop follows less than 100% behind the price';
  if (trail.watermark != null) return 'the exchange itself keeps the best price a stop has seen';
  return null;
}

/** "2%" or "150": the distance, as one text for a refusal or a log. A screen writes its own. */
export const trailText = ({ by, retracement }: VenueTrail): string => `${formatAmount(retracement)}${by === 'percent' ? '%' : ''}`;

/** The stop still waits, and follows the price. */
export const isTrailing = (trigger: Pick<UserVenueOrderTrigger, 'trail' | 'state'> | null | undefined): boolean =>
  trigger?.trail != null && trigger.state === 'waiting';
