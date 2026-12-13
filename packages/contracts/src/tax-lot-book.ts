import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const LOT_BOOK_METHODS = ['FIFO', 'LIFO', 'HIFO', 'AVERAGE'] as const;
export type LotBookMethod = (typeof LOT_BOOK_METHODS)[number];
export const lotBookMethodSchema = z.enum(LOT_BOOK_METHODS);

export const LOT_SOURCES = ['trade', 'deposit', 'reward', 'transfer_in', 'other_in'] as const;
export type LotSourceKind = (typeof LOT_SOURCES)[number];

export const lotBookInputSchema = z.object({ method: lotBookMethodSchema.optional() }).strict().optional();

const lotAssetIdSchema = z.string().regex(/^[A-Za-z0-9]{1,20}$/);
const utcDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day));

export const setLotMethodInputSchema = z.object({ assetId: lotAssetIdSchema.nullable(), method: lotBookMethodSchema.nullable() }).strict();

export const setDayMethodInputSchema = z
  .object({ day: utcDaySchema, assetId: lotAssetIdSchema.nullable(), method: lotBookMethodSchema.nullable() })
  .strict();

export const pickSaleLotInputSchema = z
  .object({ saleTxId: z.string().min(1).max(200), assetId: lotAssetIdSchema, lotId: z.string().min(1).max(300).nullable() })
  .strict();

export const setIncludeTransfersInputSchema = z.object({ include: z.boolean().nullable() }).strict();

export const LOT_TRANSFER_SOURCES = ['deposit', 'transfer_in'] as const;

export const lotChoiceSavedSchema = z.object({ saved: z.literal(true) });

export const LOT_METHOD_SOURCES = ['preview', 'day', 'asset', 'account', 'default'] as const;

export const lotBookChoicesSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('saved'),
    accountMethod: lotBookMethodSchema.nullable(),
    assetMethods: z.array(z.object({ assetId: assetIdSchema, method: lotBookMethodSchema })),
    days: z.array(z.object({ day: z.string(), assetId: assetIdSchema.nullable(), method: lotBookMethodSchema })),
    picks: z.array(z.object({ saleTxId: z.string(), assetId: assetIdSchema, lotId: z.string() })),
    includeTransfers: z.boolean().nullable(),
  }),
  z.object({ status: z.literal('unwired'), code: z.literal('tax.basis_store_unwired') }),
  z.object({ status: z.literal('unavailable'), code: z.literal('tax.choices_unavailable') }),
]);

export const lotBookValuedAtSchema = z.object({
  usd: z.string(),
  price: z.string(),
  market: z.string(),
  timeframe: z.string().nullable(),
  candleAt: z.string().nullable(),
});

export const lotBookFeeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('known'), assetId: assetIdSchema, amount: z.string(), usd: z.string().nullable() }),
  z.object({ status: z.literal('unknown') }),
]);

export const lotBookLotSchema = z.object({
  id: z.string(),
  assetId: assetIdSchema,
  acquiredAt: z.string(),
  source: z.enum(LOT_SOURCES),
  qty: z.string(),
  remaining: z.string(),
  costUsd: z.string().nullable(),
  remainingCostUsd: z.string().nullable(),
  valuedAt: lotBookValuedAtSchema.nullable(),
  daysHeld: z.number().int().nonnegative().nullable(),
  termClass: z.null(),
  basisSource: z.literal('customer-entered').optional(),
  spaceId: z.string().optional(),
  basisLotId: z.string().optional(),
  carriedFrom: z.object({ lotId: z.string(), txId: z.string(), movedAt: z.string() }).optional(),
  counted: z.boolean(),
  fee: lotBookFeeSchema.optional(),
  venueAccount: z.string().optional(),
});

export const lotBookSpacesSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    list: z.array(z.object({ spaceId: z.string(), assetId: assetIdSchema, name: z.string(), archived: z.boolean() })),
  }),
  z.object({ status: z.literal('unwired'), code: z.literal('tax.own_spaces_unwired') }),
  z.object({ status: z.literal('unavailable'), code: z.literal('tax.own_spaces_unavailable') }),
]);

export const lotBookMatchSchema = z.object({
  lotId: z.string(),
  qty: z.string(),
  costUsd: z.string().nullable(),
  proceedsUsd: z.string().nullable(),
  realizedUsd: z.string().nullable(),
  basisSource: z.literal('customer-entered').optional(),
  counted: z.boolean(),
});

export const lotBookSaleSchema = z.object({
  kind: z.enum(['sale', 'moved_out']),
  counted: z.enum(['all', 'part', 'none']),
  fee: lotBookFeeSchema.optional(),
  market: z.string().optional(),
  method: lotBookMethodSchema,
  methodSource: z.enum(LOT_METHOD_SOURCES),
  pickedLotId: z.string().nullable(),
  assetId: assetIdSchema,
  txId: z.string(),
  disposedAt: z.string(),
  qty: z.string(),
  unmatchedQty: z.string(),
  proceedsUsd: z.string().nullable(),
  costUsd: z.string().nullable(),
  realizedUsd: z.string().nullable(),
  matches: z.array(lotBookMatchSchema),
  basisSource: z.literal('customer-entered').optional(),
  venueAccount: z.string().optional(),
});

export const lotBookAssetSchema = z.object({
  assetId: assetIdSchema,
  openQty: z.string(),
  openCostUsd: z.string().nullable(),
  held: z.string(),
  uncountedQty: z.string(),
  venueAccount: z.string().optional(),
});

export const lotBookVenueSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    test: z.boolean(),
    accounts: z.array(
      z.object({
        account: z.string(),
        venueId: z.string(),
        owner: z.string(),
        subAccount: z.string().nullable(),
        asOf: z.string(),
      }),
    ),
  }),
  z.object({ status: z.literal('unwired'), code: z.literal('tax.venue_unwired') }),
  z.object({ status: z.literal('off'), code: z.literal('tax.venue_off') }),
  z.object({ status: z.literal('unavailable'), code: z.literal('tax.venue_unavailable') }),
]);

export const lotBookSchema = z.object({
  method: lotBookMethodSchema,
  preview: z.boolean(),
  choices: lotBookChoicesSchema,
  indicator: z.literal('indicator_not_tax_advice'),
  assets: z.array(lotBookAssetSchema),
  sales: z.array(lotBookSaleSchema),
  lots: z.array(lotBookLotSchema),
  realizedUsd: z.string().nullable(),
  includeTransfers: z.boolean(),
  feesUsd: z.string().nullable(),
  termRule: z.object({ status: z.literal('unset'), code: z.literal('tax.term_rule_unset') }),
  residuals: z.array(z.string()),
  outsideAssets: z.array(z.string()).optional(),
  spaces: lotBookSpacesSchema.optional(),
  venue: lotBookVenueSchema.optional(),
  manualPositions: z
    .array(
      z.object({
        id: z.string(),
        assetId: assetIdSchema,
        acquiredAt: z.string(),
        qty: z.string(),
        costUsd: z.string(),
        pricePerUnit: z.string(),
        sourceNote: z.string(),
        basisSource: z.literal('customer-entered'),
        heldApart: z.literal(true),
      }),
    )
    .optional(),
});

export const UNKNOWN_SHARE = 'unknown share' as const;

export const missingBasisItemSchema = z.object({
  lotId: z.string().nullable(),
  assetId: assetIdSchema,
  kind: z.enum(['open', 'disposal']),
  qty: z.string(),
  code: z.enum(['tax.cost_basis_unavailable', 'tax.lot_underflow']),
  effect: z.literal(UNKNOWN_SHARE),
  saleTxId: z.string().nullable(),
});

export const missingBasisSchema = z.object({
  items: z.array(missingBasisItemSchema),
});

export const basisOverrideSetInputSchema = z
  .object({
    lotId: z.string(),
    pricePerUnit: z.string(),
    date: z.string(),
    sourceNote: z.string(),
    assetId: assetIdSchema.optional(),
    qty: z.string().optional(),
  })
  .strict();

export const basisOverrideRemoveInputSchema = z.object({ lotId: z.string() }).strict();

export const basisWriteResultSchema = z.object({
  businessKey: z.string(),
  version: z.number().int().positive(),
  lotId: z.string(),
  kind: z.enum(['override', 'manual', 'tombstone']),
  basisSource: z.literal('customer-entered').nullable(),
});

export const pnlOverTimeInputSchema = z
  .object({
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }).optional(),
    utcOffsetMinutes: z
      .number()
      .int()
      .min(-14 * 60)
      .max(14 * 60),
  })
  .strict();

export const PNL_SERIES_INTERVALS = ['5m', '1h', '4h', '1d', '1w'] as const;
export const PNL_BREAKDOWN_MAX_DAYS = 400;

export const pnlMissingSchema = z.object({
  assetId: assetIdSchema,
  reason: z.enum(['no_price', 'cost_unknown']),
});

export const pnlPointSchema = z.object({
  at: z.string(),
  totalUsd: z.string().nullable(),
  realizedUsd: z.string().nullable(),
  unrealizedUsd: z.string().nullable(),
  missing: z.array(pnlMissingSchema),
});

export const pnlBreakdownRowSchema = z.object({
  key: z.string(),
  usd: z.string().nullable(),
});

export const pnlOverTimeSchema = z.object({
  indicator: z.literal('indicator_not_tax_advice'),
  from: z.string(),
  to: z.string(),
  interval: z.enum(PNL_SERIES_INTERVALS),
  includeTransfers: z.boolean(),
  points: z.array(pnlPointSchema),
  periodUsd: z.string().nullable(),
  feesUsd: z.string().nullable(),
  byAsset: z.array(pnlBreakdownRowSchema),
  byMarket: z.array(pnlBreakdownRowSchema),
  byDay: z.array(pnlBreakdownRowSchema).nullable(),
  utcOffsetMinutes: z.number().int(),
  residuals: z.array(z.string()),
});

export type PnlOverTimeInput = z.infer<typeof pnlOverTimeInputSchema>;
export type PnlOverTime = z.infer<typeof pnlOverTimeSchema>;
export type PnlPoint = z.infer<typeof pnlPointSchema>;
export type PnlSeriesInterval = (typeof PNL_SERIES_INTERVALS)[number];
export type LotBookAnswer = z.infer<typeof lotBookSchema>;
export type LotBookLot = z.infer<typeof lotBookLotSchema>;
export type LotBookSale = z.infer<typeof lotBookSaleSchema>;
export type LotBookChoices = z.infer<typeof lotBookChoicesSchema>;
export type LotBookSpaces = z.infer<typeof lotBookSpacesSchema>;
export type LotBookVenue = z.infer<typeof lotBookVenueSchema>;
export type LotBookFee = z.infer<typeof lotBookFeeSchema>;
export type LotMethodSource = (typeof LOT_METHOD_SOURCES)[number];
