import type { VenueRefusal, VenueRefusalCode, VenueRefusalError } from '@intafaced/venue-contracts';
import { TradeError } from '../spot/types.js';
import { UserVenueDoorError, type UserVenueDoorCode } from './user-venue-door.js';

const FINAL_DOOR_CODES: ReadonlySet<UserVenueDoorCode> = new Set<UserVenueDoorCode>([
  'trade.venue_market_not_listed',
  'trade.venue_routing_stopped',
  'trade.venue_market_delisted',
  'trade.venue_routing_close_only',
  'trade.venue_order_above_limit',
  'trade.equity_licence_unset',
]);

export const venueNotAsked = (err: VenueRefusalError): boolean => err.refusal.code === 'venue_down';

/** Says who stopped it: the venue, or our own service before anything was sent. */
export const refusedWords = (venue: string, what: string, { code, detail }: Pick<VenueRefusal, 'code' | 'detail'>): string =>
  code === 'never_sent' ? `${what} was not sent: ${detail}` : `${venue} refused ${what}: ${detail}`;

/** Nobody is on the other side of the book to hold the price of a market order to. */
export const noReferencePrice = (err: unknown): err is TradeError => err instanceof TradeError && err.code === 'trade.no_reference_price';

export function finalOrderRefusal(err: unknown): string | null {
  if (err instanceof UserVenueDoorError && FINAL_DOOR_CODES.has(err.code)) return err.message;
  if (noReferencePrice(err)) return err.message;
  return null;
}

/**
 * Every no an order that sells or closes can hear, and whether it passes: the same order may be taken a moment later. Our engines all ask here, and a
 * new code has to be put here before this compiles. What the exchange says in words that nobody knows passes too, because its request limit is among them.
 */
const PASSES: Readonly<Record<VenueRefusalCode, boolean>> = {
  venue_down: true,
  venue_rejected: true,
  never_sent: true,
  nonce_rejected: true,
  signature_mismatch: true,
  agent_removal_pending: true,
  insufficient_balance: true,
  feed_stale: true,
  market_halted: true,
  market_closed: true,
  market_off_hours: true,
  market_limit_only: true,
  market_cancel_only: true,
  opening_window: true,
  price_outside_venue_band: true,
  open_orders_above_venue_cap: true,
  open_interest_above_cap: true,
  zone_cap_exceeded: true,
  not_offered: false,
  builder_fee_not_published: false,
  builder_fee_not_approved: false,
  builder_fee_above_cap: false,
  builder_approval_limit: false,
  agent_not_permitted: false,
  signer_not_authorised: false,
  unknown_market: false,
  market_delisted: false,
  leverage_not_set: false,
  leverage_above_cap: false,
  higher_risk_zone: false,
  unknown_order: false,
  order_final: false,
  test_venue_outside_test: false,
  real_money_locked: false,
  invalid_client_order_key: false,
  unknown_sub_account: false,
  agent_cap_exceeded: false,
  agent_cap_inactive: false,
  agent_cap_unmeasured: false,
  agent_outside_capped_account: false,
  order_above_venue_max: false,
  order_below_venue_min: false,
};
export const passes = (code: VenueRefusalCode): boolean => PASSES[code];
/** The same of an order that was turned away before it left. Words without a code are about the order itself then, and it would only hear them again. */
export const passesUnsent = (code: VenueRefusalCode): boolean => code !== 'venue_rejected' && PASSES[code];

/** The tries in a row that sold or closed nothing, and when the first and the last of them were answered, by our own clock. */
export interface Missed {
  readonly times: number;
  readonly since: Date;
  readonly last: Date;
  readonly retryAfterSeconds?: number | undefined;
}
const AGAIN_MS = 1_000;
const AGAIN_MOST_MS = 5 * 60_000;
/** Over only after both: a fast fall uses many tries up in a minute, and a service that was away has made few. */
const OVER_AFTER_MS = 2 * 60 * 60_000;
const OVER_AFTER_TIMES = 20;

/** A second after the first miss, then twice as long each time up to five minutes, and never sooner than the exchange asked for. */
export function tryAgain({ times, since, last, retryAfterSeconds = 0 }: Missed, now: Date): 'now' | 'wait' | 'over' {
  if (times >= OVER_AFTER_TIMES && now.getTime() - since.getTime() >= OVER_AFTER_MS) return 'over';
  const pause = Math.min(AGAIN_MS * 2 ** Math.min(times - 1, 20), AGAIN_MOST_MS);
  return now.getTime() - last.getTime() >= Math.max(pause, retryAfterSeconds * 1_000) ? 'now' : 'wait';
}
