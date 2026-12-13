import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const LEDGER_HOLDINGS_HISTORY_WINDOW_INVALID = 'ledger.holdings_history_window_invalid' as const;
export const LEDGER_HOLDINGS_HISTORY_TOO_LARGE = 'ledger.holdings_history_too_large' as const;

export const LEDGER_HOLDINGS_HISTORY_BUCKETS = [60, 300, 3_600, 14_400, 86_400] as const;
export type LedgerHoldingsHistoryBucket = (typeof LEDGER_HOLDINGS_HISTORY_BUCKETS)[number];

export const LEDGER_HOLDINGS_HISTORY_MAX_ROWS = 10_000;

const decimal = /^\d+(\.\d{1,18})?$/;
const isoTime = z.string().datetime({ offset: true });

export const ledgerHoldingsHistoryInputSchema = z
  .object({
    ownerType: z.enum(['user', 'subaccount']),
    ownerId: z.string().min(1).max(128),
    from: z.string().datetime({ offset: true }),
    bucketSeconds: z.literal(LEDGER_HOLDINGS_HISTORY_BUCKETS),
  })
  .strict();
export type LedgerHoldingsHistoryInput = z.infer<typeof ledgerHoldingsHistoryInputSchema>;

export const ledgerHoldingSchema = z.object({
  assetId: assetIdSchema.min(1),
  amount: z.string().regex(decimal),
});

export const ledgerMovementSchema = z.object({
  assetId: assetIdSchema.min(1),
  module: z.string(),
  reason: z.string(),
  bucketStart: isoTime,
  inflow: z.string().regex(decimal),
  outflow: z.string().regex(decimal),
  fee: z.string().regex(decimal),
});
export type LedgerMovement = z.infer<typeof ledgerMovementSchema>;

export const ledgerHoldingsHistorySchema = z.object({
  asOf: isoTime,
  from: isoTime,
  bucketSeconds: z.literal(LEDGER_HOLDINGS_HISTORY_BUCKETS),
  holdings: z.array(ledgerHoldingSchema),
  movements: z.array(ledgerMovementSchema),
});
export type LedgerHoldingsHistory = z.infer<typeof ledgerHoldingsHistorySchema>;
