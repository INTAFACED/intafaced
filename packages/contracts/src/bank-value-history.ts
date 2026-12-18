import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const BANK_VALUE_RANGE_INVALID = 'bank.value_range_invalid' as const;
export const BANK_VALUE_RANGE_TOO_LONG = 'bank.value_range_too_long' as const;
export const BANK_VALUE_HISTORY_TOO_LARGE = 'bank.value_history_too_large' as const;
export const BANK_VALUE_HISTORY_UNAVAILABLE = 'bank.value_history_unavailable' as const;

export const VALUE_SERIES_INTERVALS = ['5m', '1h', '4h', '1d', '1w'] as const;
export type ValueSeriesInterval = (typeof VALUE_SERIES_INTERVALS)[number];

const isoTime = z.string().datetime({ offset: true });
const signedDecimal = /^-?\d+(\.\d{1,18})?$/;
const usd = z.string().regex(signedDecimal);

export const bankValueOverTimeInputSchema = z
  .object({
    from: isoTime,
    to: isoTime.optional(),
  })
  .strict();
export type BankValueOverTimeInput = z.infer<typeof bankValueOverTimeInputSchema>;

export const bankValueMissingSchema = z.object({
  assetId: assetIdSchema.min(1),
  reason: z.literal('no_price'),
});

export const bankValuePointSchema = z.object({
  at: isoTime,
  valueUsd: usd.nullable(),
  missing: z.array(bankValueMissingSchema),
});
export type BankValuePoint = z.infer<typeof bankValuePointSchema>;

export const bankValueBridgeSchema = z.object({
  openingUsd: usd.nullable(),
  depositsUsd: usd.nullable(),
  withdrawalsUsd: usd.nullable(),
  feesUsd: usd.nullable(),
  otherFlowsUsd: usd.nullable(),
  flowFree: z.boolean().optional(),
  marketMoveUsd: usd.nullable(),
  closingUsd: usd.nullable(),
  missing: z.array(bankValueMissingSchema),
});
export type BankValueBridge = z.infer<typeof bankValueBridgeSchema>;

export const bankValueOverTimeSchema = z.object({
  from: isoTime,
  to: isoTime,
  interval: z.enum(VALUE_SERIES_INTERVALS),
  points: z.array(bankValuePointSchema),
  bridge: bankValueBridgeSchema,
});
export type BankValueOverTime = z.infer<typeof bankValueOverTimeSchema>;

export const bankHoldingsChangeRowSchema = z.object({
  assetId: assetIdSchema.min(1),
  startAmount: z.string().regex(signedDecimal),
  endAmount: z.string().regex(signedDecimal),
  change: z.string().regex(signedDecimal),
  startPriceUsd: usd.nullable(),
  endPriceUsd: usd.nullable(),
  startValueUsd: usd.nullable(),
  endValueUsd: usd.nullable(),
});
export type BankHoldingsChangeRow = z.infer<typeof bankHoldingsChangeRowSchema>;

export const bankHoldingsChangeSchema = z.object({
  from: isoTime,
  to: isoTime,
  rows: z.array(bankHoldingsChangeRowSchema),
});
export type BankHoldingsChange = z.infer<typeof bankHoldingsChangeSchema>;
