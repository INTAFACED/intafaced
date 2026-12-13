import { z } from 'zod';
import { decimalString } from './instruments.js';

export const VALUATION_PRICES_PROCEDURE = 'valuation.prices' as const;
export const VALUATION_PRICES_UNSET = 'valuation.prices_unset' as const;

const assetId = z.string().regex(/^[A-Z0-9]{2,16}$/);

export const valuationPriceSchema = z.object({
  asset: assetId,
  usd: decimalString.refine((value) => /[1-9]/.test(value), 'a published price is greater than zero'),
});
export type ValuationPrice = z.infer<typeof valuationPriceSchema>;

export const valuationPricesOutputSchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(false), code: z.literal(VALUATION_PRICES_UNSET) }),
  z.object({
    published: z.literal(true),
    test: z.boolean(),
    source: z.string().min(1).max(80),
    asOf: z.string().datetime({ offset: true }),
    prices: z
      .array(valuationPriceSchema)
      .max(500)
      .refine((rows) => new Set(rows.map((row) => row.asset)).size === rows.length, 'one price per asset'),
  }),
]);
export type ValuationPrices = z.infer<typeof valuationPricesOutputSchema>;

export const valuationPricesReplySchema = z.discriminatedUnion('published', [
  valuationPricesOutputSchema.options[0],
  valuationPricesOutputSchema.options[1].extend({ prices: z.array(z.object({ asset: assetId, usd: decimalString })).max(500) }),
]);
const pricesOf = (reply: unknown) => {
  const parsed = valuationPricesReplySchema.safeParse(reply);
  return parsed.success ? (parsed.data.published ? parsed.data.prices : []) : undefined;
};
export const everyPriceAboveZero = (reply: unknown): boolean => pricesOf(reply)?.every((row) => /[1-9]/.test(row.usd)) ?? false;
export const onePricePerAsset = (reply: unknown): boolean => {
  const rows = pricesOf(reply);
  return rows !== undefined && new Set(rows.map((row) => row.asset)).size === rows.length;
};
