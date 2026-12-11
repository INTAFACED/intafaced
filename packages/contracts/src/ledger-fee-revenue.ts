import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const LEDGER_FEE_REVENUE_WINDOW_INVALID = 'ledger.fee_revenue_window_invalid' as const;

const decimal = /^\d+(\.\d{1,18})?$/;
const signedDecimal = /^-?\d+(\.\d{1,18})?$/;

export const ledgerFeeRevenueInputSchema = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
});
export type LedgerFeeRevenueInput = z.infer<typeof ledgerFeeRevenueInputSchema>;

export const ledgerFeeRevenueAssetSchema = z.object({
  venueId: z.string().min(1).nullable(),
  assetId: assetIdSchema.min(1),
  earned: z.string().regex(decimal),
  returned: z.string().regex(decimal),
  net: z.string().regex(signedDecimal),
  collected: z.string().regex(decimal).nullable(),
});
export type LedgerFeeRevenueAsset = z.infer<typeof ledgerFeeRevenueAssetSchema>;

export const ledgerFeeRevenueSchema = z.object({
  from: z.string(),
  to: z.string(),
  assets: z.array(ledgerFeeRevenueAssetSchema),
});
export type LedgerFeeRevenue = z.infer<typeof ledgerFeeRevenueSchema>;
