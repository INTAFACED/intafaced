import { z } from 'zod';
import { marketSchema } from '@intafaced/exchange-contract/schemas';
import { defineCopy } from '../../shared/i18n';
import { decimalSchema, parseAmount } from '../../shared/money';

const copy = defineCopy(
  'trade.listing',
  { expectedAPositiveExactDecimalString: 'Expected a positive exact decimal string' },
  {
    es: { expectedAPositiveExactDecimalString: 'Se esperaba una cadena decimal exacta positiva' },
    fr: { expectedAPositiveExactDecimalString: 'Une chaîne décimale exacte positive était attendue' },
  },
);
export const positive = decimalSchema.refine((value) => parseAmount(value) > 0n, {
  error: () => copy.t('expectedAPositiveExactDecimalString'),
});

export const listingSchema = marketSchema.extend({
  orderable: z.boolean(),
  precision: z.object({ price: positive, amount: positive }),
  taker: decimalSchema.nullable(),
  maker: decimalSchema.nullable(),
});
export type Listing = z.infer<typeof listingSchema>;
