import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);

const pnlSpan = z
  .object({
    asset: z.string(),
    realisedPnl: decimal,
    settlementAdjustment: decimal.optional(),
    fees: decimal,
    profit: decimal,
  })
  .strict();

export const tradeDeskSnapshotInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    since: z.string().datetime(),
  })
  .strict();
export type TradeDeskSnapshotInput = z.infer<typeof tradeDeskSnapshotInputSchema>;

export const tradeDeskPositionSchema = z
  .object({
    symbol: z.string().min(1),
    side: z.enum(['long', 'short']),
    size: decimal,
    entryPrice: decimal,
    markPrice: decimal,
    unrealisedPnl: decimal,
    margin: decimal,
    liquidationPrice: decimal.nullable(),
  })
  .strict();

export const tradeDeskAccountSchema = z
  .object({
    owner: z.string().min(1),
    subAccount: z.string().nullable(),
    accountValue: decimal.nullable(),
    marginUsed: decimal,
    marginUse: decimal.nullable(),
    unrealisedPnl: decimal,
    positions: z.array(tradeDeskPositionSchema),
  })
  .strict();

export const tradeDeskFillSchema = z
  .object({
    fillId: z.string().min(1),
    symbol: z.string().min(1),
    side: z.enum(['buy', 'sell']),
    price: decimal,
    amount: decimal,
    realisedPnl: decimal.nullable(),
    settlementAdjustment: decimal.optional(),
    fee: decimal,
    feeAsset: z.string().min(1),
    filledAt: z.string().datetime(),
  })
  .strict();

export const tradeDeskSnapshotSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('off') }).strict(),
  z
    .object({
      state: z.literal('read'),
      test: z.boolean(),
      asOf: z.string().datetime(),
      weekStart: z.string().datetime(),
      accounts: z.array(tradeDeskAccountSchema),
      fills: z.array(tradeDeskFillSchema),
      week: pnlSpan,
      dayStart: z.string().datetime(),
      today: pnlSpan,
    })
    .strict(),
  z.object({ state: z.literal('unreadable'), venue: z.string().min(1), test: z.boolean() }).strict(),
]);
export type TradeDeskSnapshot = Extract<z.infer<typeof tradeDeskSnapshotSchema>, { state: 'read' }>;

export type TradeDeskSnapshotResult =
  z.infer<typeof tradeDeskSnapshotSchema> | { readonly state: 'unavailable'; readonly code: 'trade.desk_snapshot_unavailable' };

export interface TradeDeskSnapshotPort {
  read(input: TradeDeskSnapshotInput): Promise<TradeDeskSnapshotResult>;
}

export const TRADE_DESK_SNAPSHOT = defineProcedure({
  name: 'trade.venue.deskSnapshot',
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  kind: 'mutation',
  path: 'venue.deskSnapshot',
  access: { caller: 'service', callers: ['svc-notify'] },
  refusals: { 'trade.desk_snapshot_unavailable': 'SERVICE_UNAVAILABLE' },
  input: tradeDeskSnapshotInputSchema,
  output: tradeDeskSnapshotSchema,
  samples: [
    { verdict: 'accept', input: { userId: 'user-1', since: '2026-11-23T00:00:00.000Z' } },
    { verdict: 'refuse', input: { userId: 'user-1', since: 'yesterday' } },
  ],
});
