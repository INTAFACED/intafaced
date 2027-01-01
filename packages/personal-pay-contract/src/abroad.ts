import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import { amountSchema, idSchema, instantSchema } from './schemas.js';

/**
 * PAYING A SHOP IN ANOTHER COUNTRY BY THE CODE AT ITS TILL: Singapore, Thailand, Malaysia, Brazil and India. The shop gets its own money from a partner, and the
 * partner gets the dollars that the person's wallet signed for. It is a payment like every other one to a partner (`spends.ts`): this only reads the code, says
 * the price, and offers that payment. Signing, and what became of it, is there.
 */
const base = { service: 'svc-personal-pay', transport: 'http', access: { caller: 'signedIn' } } as const;
const WHO = { 'personal_pay.sign_in': 'UNAUTHORIZED', 'personal_pay.names_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const INVALID = { 'personal_pay.input_invalid': 'BAD_REQUEST' } as const;
/** No partner is set, or theirs doesn't answer. */
const PARTNER = { 'personal_pay.shops_closed': 'SERVICE_UNAVAILABLE' } as const;
/** It isn't a shop that can be paid here, or not with this amount. */
const SHOP = { 'personal_pay.shop_unknown': 'NOT_FOUND', 'personal_pay.amount_wrong': 'BAD_REQUEST' } as const;
/** No rate that may be used: an old one, two that don't agree, or one that jumped. */
const RATE = { 'personal_pay.rate_closed': 'SERVICE_UNAVAILABLE' } as const;

const codeSchema = z.string().min(10).max(2_048);
const currencySchema = z.enum(['SGD', 'THB', 'MYR', 'BRL', 'INR']);
/** In the shop's money, with at most two decimals. */
const localSchema = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, 'an amount with at most two decimals');
/** What they type themselves. A code that names its amount takes none. */
const said = { code: codeSchema, amount: localSchema.optional(), tip: localSchema.optional() };

export const abroadShopSchema = z.object({
  /** As the partner knows it, and not as the code calls it. */
  name: z.string(),
  city: z.string(),
  currency: currencySchema,
  /** The bill in the code, without what the shop adds. Null: whoever pays types it. */
  amount: localSchema.nullable(),
  charge: z.union([z.object({ fixed: localSchema }), z.object({ percent: localSchema })]).nullable(),
  asksTip: z.boolean(),
  /** One bill, so it is paid once. */
  once: z.boolean(),
  /** Their own payment of this bill, if there is one already. */
  paid: idSchema.nullable(),
  /** Somebody has paid it. */
  taken: z.boolean(),
  closed: z.boolean(),
});
export type AbroadShop = z.infer<typeof abroadShopSchema>;
export const abroadPriceSchema = z.object({
  /** In the shop's money: what it gets, and of what that is made. */
  total: localSchema,
  bill: localSchema,
  charge: localSchema,
  tip: localSchema,
  /** All of it, in dollars. `ours` is in it. */
  amount: amountSchema,
  ours: amountSchema,
  /** How much of the shop's money one dollar buys, and when that was so. */
  perDollar: z.string(),
  rateAt: z.number().int(),
  /** So long they can say yes to it. */
  goodUntil: instantSchema,
});
export type AbroadPrice = z.infer<typeof abroadPriceSchema>;

const CODE = 'upi://pay?pa=store@bank&am=45.50&tr=T-1';
const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
/** Who a scanned code pays. It pays nothing. Null: nobody here can pay that shop. */
export const ABROAD_SHOP = defineProcedure({
  ...base,
  name: 'personal_pay.abroad.shop',
  method: 'POST',
  path: '/v1/abroad/shop',
  refusals: { ...WHO, ...INVALID, ...PARTNER },
  input: z.object({ code: codeSchema }).strict(),
  output: z.object({ shop: abroadShopSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { code: CODE } },
    { verdict: 'refuse', input: { code: '' } },
  ],
});
export const ABROAD_PRICE = defineProcedure({
  ...base,
  name: 'personal_pay.abroad.price',
  method: 'POST',
  path: '/v1/abroad/price',
  refusals: { ...WHO, ...INVALID, ...PARTNER, ...SHOP, ...RATE },
  input: z.object(said).strict(),
  output: abroadPriceSchema,
  samples: [
    { verdict: 'accept', input: { code: CODE, tip: '2.5' } },
    { verdict: 'refuse', input: { code: CODE, amount: 45.5 } },
  ],
});
/** Offers the payment they were shown, so that they can sign it (`SPEND_WORDS`, `SPEND_SIGN`) under the same id. The same call again changes nothing. */
export const ABROAD_PAY = defineProcedure({
  ...base,
  name: 'personal_pay.abroad.pay',
  method: 'POST',
  path: '/v1/abroad/payments',
  refusals: {
    ...WHO,
    ...INVALID,
    ...PARTNER,
    ...SHOP,
    /** The rate they were shown is too old by now, or the price isn't the one they saw. */
    'personal_pay.price_over': 'CONFLICT',
    'personal_pay.bill_paid': 'CONFLICT',
    'personal_pay.id_used': 'CONFLICT',
    'personal_pay.spends_unset': 'SERVICE_UNAVAILABLE',
  },
  /** `dollars` and `rateAt`: as the price said them. */
  input: z.object({ ...said, id: idSchema, dollars: amountSchema, rateAt: z.number().int() }).strict(),
  output: z.object({ id: idSchema }),
  samples: [
    { verdict: 'accept', input: { code: CODE, id: ID, dollars: '0.52', rateAt: 1_798_800_000_000 } },
    { verdict: 'refuse', input: { code: CODE, id: ID, rateAt: 1_798_800_000_000 } },
  ],
});
/** Codes to try it with. Only a made-up partner has any. */
export const ABROAD_CODES = defineProcedure({
  ...base,
  name: 'personal_pay.abroad.codes',
  method: 'GET',
  path: '/v1/abroad/codes',
  refusals: WHO,
  output: z.object({
    codes: z.array(
      z.object({
        code: codeSchema,
        name: z.string(),
        country: z.string(),
        about: z.string(),
        currency: currencySchema,
        amount: localSchema.nullable(),
      }),
    ),
  }),
});
