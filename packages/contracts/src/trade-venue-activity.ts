import { z } from 'zod';
import type { ServiceName } from './service-keys.js';

export const TRADE_VENUE_ACTIVITY_PROCEDURE = 'venue.ownActivity' as const;

export const TRADE_VENUE_ACTIVITY_CALLERS: readonly ServiceName[] = ['svc-tax'];

export const tradeVenueActivityInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
  })
  .strict();
export type TradeVenueActivityInput = z.infer<typeof tradeVenueActivityInputSchema>;

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);

export const tradeVenueSpotFillSchema = z
  .object({
    fillId: z.string().min(1),
    symbol: z.string().min(1),
    base: z.string().min(1),
    quote: z.string().min(1),
    side: z.enum(['buy', 'sell']),
    price: decimal,
    amount: decimal,
    fee: decimal,
    feeAsset: z.string().min(1),
    filledAt: z.string().datetime(),
  })
  .strict();
export type TradeVenueSpotFill = z.infer<typeof tradeVenueSpotFillSchema>;

export const tradeVenueOwnMoveSchema = z
  .object({
    moveId: z.string().min(1),
    subAccount: z.string().min(1),
    direction: z.enum(['into_sub_account', 'out_of_sub_account']),
    asset: z.string().min(1),
    amount: decimal,
    settledAt: z.string().datetime(),
  })
  .strict();
export type TradeVenueOwnMove = z.infer<typeof tradeVenueOwnMoveSchema>;

export const tradeVenueArrivalSchema = z
  .object({
    arrivalId: z.string().min(1),
    kind: z.enum(['deposit', 'transfer_in', 'reward']),
    asset: z.string().min(1),
    amount: decimal,
    arrivedAt: z.string().datetime(),
  })
  .strict();
export type TradeVenueArrival = z.infer<typeof tradeVenueArrivalSchema>;

export const tradeVenueAccountActivitySchema = z
  .object({
    venueId: z.string().min(1),
    owner: z.string().regex(/^0x[0-9a-f]{40}$/),
    subAccount: z.string().nullable(),
    balances: z.array(z.object({ asset: z.string().min(1), total: decimal }).strict()),
    fills: z.array(tradeVenueSpotFillSchema),
    transfers: z.array(tradeVenueOwnMoveSchema).optional(),
    arrivals: z.array(tradeVenueArrivalSchema).optional(),
    asOf: z.string().datetime(),
  })
  .strict();
export type TradeVenueAccountActivity = z.infer<typeof tradeVenueAccountActivitySchema>;

export const tradeVenueActivitySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('off') }).strict(),
  z
    .object({
      state: z.literal('read'),
      test: z.boolean(),
      accounts: z.array(tradeVenueAccountActivitySchema),
    })
    .strict(),
]);
export type TradeVenueActivity = z.infer<typeof tradeVenueActivitySchema>;

export type TradeVenueActivityResult =
  TradeVenueActivity | { readonly state: 'unavailable'; readonly code: 'trade.venue_activity_unavailable' };

export interface TradeVenueActivityPort {
  read(input: TradeVenueActivityInput): Promise<TradeVenueActivityResult>;
}
