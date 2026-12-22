import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  VENUE_REVIEW_POSITIONS,
  VENUE_REVIEW_QUOTE,
  venueReviewSchema,
  type ReviewedOrder,
} from '@intafaced/contracts/trade-venue-review-procedures';
import { reviewTarget } from './action-guard.js';
import { parseAmount } from '@intafaced/ledger-client/money';
import { encodeVenueWire, VenueRefusalError, type PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import { toCcxtError } from '../ccxt-errors.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

interface Said {
  readonly code: string;
  readonly message: string;
  readonly retryAfterSeconds: number | null;
}

function said(err: unknown): Said | null {
  if (err instanceof VenueRefusalError) {
    const { code, detail, retryAfterSeconds = null } = err.refusal;
    return { code: `trade.venue.${code}`, message: detail, retryAfterSeconds };
  }
  if (err instanceof UserVenueDoorError) return { code: err.code, message: err.message, retryAfterSeconds: null };
  const body = toCcxtError(err)?.body;
  return body ? { code: body.intafacedCode ?? body.code, message: body.message, retryAfterSeconds: null } : null;
}

const refusalOf: RefusalOf = (err) => {
  const words = said(err);
  const status = words && VENUE_REVIEW_QUOTE.refusals[words.code];
  return words && status ? { code: words.code, error: new TRPCError({ code: status, message: words.message, cause: err }) } : undefined;
};

async function orRefused<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (err) {
    const words = said(err);
    if (!words || words.code in VENUE_REVIEW_QUOTE.refusals) throw err;
    return { state: 'refused' as const, ...words };
  }
}

const intentOf = (order: ReviewedOrder): PlaceUserOrderIntent => ({
  ...order,
  amount: parseAmount(order.amount),
  price: parseAmount(order.price),
  label: order.label ?? null,
});

export interface VenueDoors {
  door(venueId?: string | null): Promise<Pick<UserVenueDoor, 'positionRefs' | 'review'>>;
}

export function venueReviewRouter(venues: VenueDoors | null | undefined) {
  const doorOf = async (venueId?: string) => {
    if (!venues) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
    return venues.door(venueId);
  };
  const parts = { refusalOf, checks: venueChecks };
  return router({
    positions: mountRecord(
      VENUE_REVIEW_POSITIONS,
      ({ ctx, input }) =>
        orRefused(async () => {
          const read = await (await doorOf(input.venueId)).positionRefs(ctx.principal, input.owner);
          return { state: 'ready' as const, ...read, asOf: read.asOf.toISOString() };
        }),
      parts,
    ),
    quote: mountRecord(
      VENUE_REVIEW_QUOTE,
      ({ ctx, input: { owner, target, order } }) =>
        orRefused(async () => {
          const door = await doorOf(reviewTarget(target).venue);
          const { order: planned, ...review } = await door.review(ctx.principal, { owner, target, order: intentOf(order) });
          return venueReviewSchema.parse(encodeVenueWire({ ...review, state: 'ready', order: planned }));
        }),
      parts,
    ),
  });
}
