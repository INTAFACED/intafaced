import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { payAmountStringSchema, payAssetCodeSchema, payMerchantIdSchema, payTimestampSchema } from './merchant-control.js';
import { payListCursorSchema, payListSearchSchema, payMerchantFailureSchema, payPageSchema } from './pay-merchant-reads.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const pageLimitSchema = z.number().int().min(1).max(200).optional();

const checkoutSettingsRecordSchema = z.record(z.string(), jsonValueSchema);

export const payCheckoutSettingsGetInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
  })
  .strict();

export const payCheckoutSettingsSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_configured') }).strict(),
  z
    .object({
      status: z.literal('configured'),
      profileId: z.string().guid(),
      checkoutConfig: checkoutSettingsRecordSchema,
      feeRouting: checkoutSettingsRecordSchema.nullable(),
      domains: z.array(z.string()),
      createdAt: payTimestampSchema,
    })
    .strict(),
]);
export type PayCheckoutSettings = z.infer<typeof payCheckoutSettingsSchema>;

export const payDestinationScreeningSchema = z.literal('not_recorded');
export const payDestinationDefaultSchema = z.enum(['unset', 'default']);

export const payDestinationStateSchema = z.enum(['unverified', 'held', 'active']);
export type PayDestinationState = z.infer<typeof payDestinationStateSchema>;

export const payPayoutDestinationItemSchema = z
  .object({
    id: z.string().guid(),
    merchantId: payMerchantIdSchema,
    railId: z.string().min(1).max(64),
    kind: z.string().min(1).max(32),
    destinationMasked: z.string().min(1).max(64),
    screeningState: payDestinationScreeningSchema,
    defaultFlag: payDestinationDefaultSchema,
    createdAt: payTimestampSchema,
    lastUsedAt: payTimestampSchema.nullable(),
    state: payDestinationStateSchema,
    activatesAt: payTimestampSchema.nullable(),
  })
  .strict();
export type PayPayoutDestinationItem = z.infer<typeof payPayoutDestinationItemSchema>;

export const payDestinationCancelHoldInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    destinationId: z.string().guid(),
  })
  .strict();
export const payDestinationCancelHoldOutputSchema = z
  .object({
    destinationId: z.string().guid(),
    state: z.literal('unverified'),
    changed: z.boolean(),
  })
  .strict();

export const payDestinationAddOutputSchema = z.object({
  kind: z.string(),
  ref: z.string(),
  railId: z.string(),
  status: z.literal('unverified'),
  activatesAt: z.null(),
});

export const payDestinationRemoveOutputSchema = z.object({ removed: z.literal(true) });

export const payPayoutListItemSchema = z.object({
  id: z.string(),
  merchantId: z.string(),
  window: z.string(),
  assetId: payAssetCodeSchema,
  gross: payAmountStringSchema,
  fees: payAmountStringSchema,
  net: payAmountStringSchema,
  status: z.enum(['pending', 'posted', 'paid_out', 'failed']),
  payoutMethod: z.string().nullable(),
  payoutReference: z.string().nullable(),
  createdAt: payTimestampSchema,
});
export type PayPayoutListItem = z.infer<typeof payPayoutListItemSchema>;

export const PAY_EXPORT_KINDS = ['payments', 'settlements', 'payouts', 'refunds', 'ledger_statement', 'disputes', 'fees'] as const;
export type PayExportKind = (typeof PAY_EXPORT_KINDS)[number];

export const payExportJobSchema = z.object({
  jobId: z.string(),
  kind: z.enum(PAY_EXPORT_KINDS),
  filters: z.object({
    from: z.string().optional(),
    to: z.string().optional(),
    status: z.string().optional(),
    assetId: assetIdSchema.optional(),
    amountMin: z.string().optional(),
    amountMax: z.string().optional(),
  }),
  columns: z.array(z.string()),
  status: z.enum(['queued', 'running', 'ready', 'failed', 'expired']),
  failureCode: z.string().nullable(),
  fileName: z.string().nullable(),
  sizeBytes: z.string().nullable(),
  rowCount: z.number().int().nullable(),
  sha256: z.string().nullable(),
  requestedBy: z.string(),
  asOf: payTimestampSchema.nullable(),
  generatedAt: payTimestampSchema.nullable(),
  expiresAt: payTimestampSchema.nullable(),
  createdAt: payTimestampSchema,
  completedAt: payTimestampSchema.nullable(),
});
export type PayExportJob = z.infer<typeof payExportJobSchema>;

export const payExportDownloadSchema = z.object({
  fileName: z.string(),
  contentType: z.string(),
  content: z.string(),
  sha256: z.string(),
  rowCount: z.number().int(),
});
export type PayExportDownload = z.infer<typeof payExportDownloadSchema>;

export const payActivityItemSchema = z.object({
  id: z.string(),
  occurredAt: payTimestampSchema,
  actorId: z.string(),
  action: z.string(),
  objectType: z.string(),
  objectId: z.string(),
  detail: z.record(z.string(), z.string()),
});
export type PayActivityItem = z.infer<typeof payActivityItemSchema>;

export const payPayoutDestinationListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
  })
  .strict();

export const payRefundStatusSchema = z.enum(['posted', 'settled', 'reversed']);
export const payRefundPotSchema = z.enum(['clearing', 'merchantProceeds', 'userAvailable']);

export const payRefundLedgerEffectSchema = z
  .object({
    recorded: z.boolean(),
    pot: payRefundPotSchema.nullable(),
    ledgerTxId: z.string().guid().nullable(),
    direction: z.enum(['debit', 'credit']).nullable(),
  })
  .strict();

const paymentStatusSchema = z.enum(['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed']);

export const payRefundItemSchema = z
  .object({
    id: z.string().guid(),
    refundId: z.string().min(1).max(200),
    paymentId: z.string().guid(),
    merchantId: payMerchantIdSchema,
    amount: payAmountStringSchema,
    assetId: payAssetCodeSchema,
    reason: z.string().min(1).max(200).nullable(),
    actor: z.string().guid().nullable(),
    status: payRefundStatusSchema,
    createdAt: payTimestampSchema,
    settledAt: payTimestampSchema.nullable(),
    source: z.enum(['clearing', 'settled']).nullable(),
    ledgerEffect: payRefundLedgerEffectSchema,
    payment: z
      .object({
        paymentId: z.string().guid(),
        status: paymentStatusSchema,
      })
      .strict(),
  })
  .strict();
export type PayRefundItem = z.infer<typeof payRefundItemSchema>;

export const payRefundListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    status: payRefundStatusSchema.optional(),
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
    search: payListSearchSchema.optional(),
    assetId: payAssetCodeSchema.optional(),
    from: payTimestampSchema.optional(),
    to: payTimestampSchema.optional(),
    paymentId: z.string().guid().optional(),
  })
  .strict();

export const payRefundGetInputSchema = z
  .object({
    refundEventId: z.string().guid(),
  })
  .strict();

export const payStatementKindSchema = z.enum(['payment_captured', 'fee', 'refund', 'chargeback', 'settlement', 'payout', 'reserve']);

export const payStatementAccountSchema = z.enum(['clearing', 'proceeds', 'userAvailable', 'houseFees', 'payoutHold']);

const paySignedAmountStringSchema = z
  .string()
  .regex(/^-?\d+(\.\d{1,18})?$/, 'window nets are signed decimal strings with at most 18 decimal places');

export const payStatementLineSchema = z
  .object({
    id: z.string().guid(),
    merchantId: payMerchantIdSchema,
    at: payTimestampSchema,
    assetId: payAssetCodeSchema,
    kind: payStatementKindSchema,
    amount: payAmountStringSchema,
    account: payStatementAccountSchema,
    direction: z.enum(['debit', 'credit']),
    runningClearing: payAmountStringSchema.nullable(),
    runningProceeds: payAmountStringSchema.nullable(),
    windowNet: paySignedAmountStringSchema.nullable(),
    runningOrder: z.enum(['clear', 'order_ambiguous']),
    runningReason: z.enum(['no_opening', 'order_ambiguous']).nullable(),
    paymentId: z.string().guid().nullable(),
    settlementId: z.string().guid().nullable(),
    ledgerTxId: z.string().guid(),
  })
  .strict();
export type PayStatementLine = z.infer<typeof payStatementLineSchema>;

export const payStatementTieAccountSchema = z
  .object({
    assetId: payAssetCodeSchema,
    clearing: z
      .object({
        statement: payAmountStringSchema.nullable(),
        ledger: payAmountStringSchema,
        matches: z.boolean().nullable(),
      })
      .strict(),
    proceeds: z
      .object({
        statement: payAmountStringSchema.nullable(),
        ledger: payAmountStringSchema,
        matches: z.boolean().nullable(),
      })
      .strict(),
  })
  .strict();

export const payStatementListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
    assetId: payAssetCodeSchema.optional(),
    from: payTimestampSchema.optional(),
    to: payTimestampSchema.optional(),
  })
  .strict();

export const payStatementOpeningSchema = z
  .object({
    assetId: payAssetCodeSchema,
    clearing: payAmountStringSchema,
    proceeds: payAmountStringSchema,
  })
  .strict();

export const payStatementPageSchema = payPageSchema(payStatementLineSchema).extend({
  runningBalances: z.enum(['within_range', 'from_opening']),
  opening: z.array(payStatementOpeningSchema).nullable(),
  tieOut: z
    .object({
      reserve: z.literal('not_booked'),
      accounts: z.array(payStatementTieAccountSchema),
    })
    .strict(),
});
export type PayStatementPage = z.infer<typeof payStatementPageSchema>;

export const payLifecycleKindSchema = z.enum([
  'settlement.opened',
  'settlement.posted',
  'settlement.released',
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'approval.voided',
  'approval.expired',
  'approval.consumed',
  'payout.admitted',
  'rail.sent',
  'rail.confirmed',
  'rail.refused',
  'payout.reversed',
]);

export const payLifecycleStatusSchema = z.enum(['pending', 'posted', 'paid_out', 'failed']);

export const payLifecycleEventSchema = z
  .object({
    id: z.string().guid(),
    at: payTimestampSchema.nullable(),
    timeKnown: z.boolean(),
    kind: payLifecycleKindSchema,
    approvalId: z.string().guid().nullable(),
    railId: z.string().min(1).max(64).nullable(),
    destinationKind: z.string().min(1).max(32).nullable(),
    destinationMasked: z.string().min(1).max(64).nullable(),
    failure: payMerchantFailureSchema.nullable(),
  })
  .strict()
  .refine((event) => event.timeKnown === (event.at !== null), {
    message: 'A lifecycle event names a timestamp only when the time is known',
  });

export const payPayoutLifecycleSchema = z
  .object({
    settlementId: z.string().guid(),
    status: payLifecycleStatusSchema,
    screening: payDestinationScreeningSchema,
    fee: payAmountStringSchema.nullable(),
    destination: z
      .object({
        railId: z.string().min(1).max(64),
        kind: z.string().min(1).max(32),
        destinationMasked: z.string().min(1).max(64),
      })
      .strict()
      .nullable(),
    failure: payMerchantFailureSchema.nullable(),
    events: z.array(payLifecycleEventSchema),
  })
  .strict();
export type PayPayoutLifecycle = z.infer<typeof payPayoutLifecycleSchema>;

export const payPayoutLifecycleInputSchema = z
  .object({
    settlementId: z.string().guid(),
  })
  .strict();
