import { SPEND_STATES } from '@intafaced/money-contract/ways';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import { amountSchema, idSchema, instantSchema } from './schemas.js';

/**
 * PAYING A SHOP THAT TAKES NOTHING OF OURS, WITH A PASS OF ITS OWN: a code for its till, worth so many dollars there. A supplier makes the pass and gets the
 * dollars that the person's wallet signed for. It is a payment like every other one to a partner (`spends.ts`): this only says what a shop sells, offers that
 * payment and keeps the code. Signing it, and what became of it, is there.
 */
const base = { service: 'svc-personal-pay', transport: 'http', access: { caller: 'signedIn' } } as const;
const WHO = { 'personal_pay.sign_in': 'UNAUTHORIZED', 'personal_pay.names_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const INVALID = { 'personal_pay.input_invalid': 'BAD_REQUEST' } as const;
const NOT_FOUND = { 'personal_pay.not_found': 'NOT_FOUND' } as const;

/** Dollars, in whole cents. */
const centsSchema = z.string().regex(/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/, 'an amount with at most two decimals');
const shopIdSchema = z.string().regex(/^[a-z0-9-]{2,40}$/);

export const passShopSchema = z.object({
  id: shopIdSchema,
  name: z.string(),
  about: z.string(),
  min: amountSchema,
  max: amountSchema,
  /** It sells every multiple of this. Null: only `amounts`. */
  step: amountSchema.nullable(),
  amounts: z.array(amountSchema).nullable(),
});
export type PassShop = z.infer<typeof passShopSchema>;
/** A pass, without its code. */
export const passSchema = z.object({
  id: idSchema,
  shop: z.string(),
  /** What had to be paid at the till, and what the pass is worth. It cost the same. */
  price: amountSchema,
  face: amountSchema,
  state: z.enum(SPEND_STATES),
  /** So much of it its owner says they have paid with, and the rest. No till tells us. */
  used: amountSchema,
  left: amountSchema,
  createdAt: instantSchema,
});
export type Pass = z.infer<typeof passSchema>;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
/** Where a pass can be bought. None: nobody supplies any here. */
export const PASS_SHOPS = defineProcedure({
  ...base,
  name: 'personal_pay.passes.shops',
  method: 'GET',
  path: '/v1/pass-shops',
  refusals: WHO,
  output: z.object({ shops: z.array(passShopSchema) }),
});
/** Offers the payment for one pass, so that they can sign it (`SPEND_WORDS`, `SPEND_SIGN`) under the same id. The same call again changes nothing. */
export const PASS_BUY = defineProcedure({
  ...base,
  name: 'personal_pay.passes.buy',
  method: 'POST',
  path: '/v1/passes',
  refusals: {
    ...WHO,
    ...INVALID,
    /** Nobody supplies passes here. */
    'personal_pay.passes_closed': 'SERVICE_UNAVAILABLE',
    /** This shop doesn't sell that pass for this price, or not any more. */
    'personal_pay.pass_unsold': 'CONFLICT',
    'personal_pay.id_used': 'CONFLICT',
    'personal_pay.amount_wrong': 'BAD_REQUEST',
    'personal_pay.spends_unset': 'SERVICE_UNAVAILABLE',
  },
  /** `price`: what has to be paid at the till. `face`: the pass they chose for it, which costs what it is worth. */
  input: z.object({ id: idSchema, shop: shopIdSchema, price: centsSchema, face: centsSchema }).strict(),
  output: z.object({ id: idSchema }),
  samples: [
    { verdict: 'accept', input: { id: ID, shop: 'station-books', price: '23.47', face: '25' } },
    { verdict: 'refuse', input: { id: ID, shop: 'station-books', price: '23.475', face: '25' } },
    { verdict: 'refuse', input: { id: ID, shop: 'station-books', price: 23.47, face: '25' } },
  ],
});
/** Every pass they signed for, those with something left on them first. */
export const PASSES_LIST = defineProcedure({
  ...base,
  name: 'personal_pay.passes.list',
  method: 'GET',
  path: '/v1/passes',
  refusals: WHO,
  output: z.object({ passes: z.array(passSchema) }),
});
/** What the till reads. It is as good as cash, so it stands nowhere else, and only its buyer gets it, once it is paid. */
export const PASS_CODE = defineProcedure({
  ...base,
  name: 'personal_pay.passes.code',
  method: 'GET',
  path: '/v1/passes/:id/code',
  params: z.object({ id: z.string() }),
  refusals: {
    ...WHO,
    ...NOT_FOUND,
    /** It isn't paid yet, or the dollars went back. */
    'personal_pay.pass_not_ready': 'CONFLICT',
    /** Whoever froze their account may have lost the phone. */
    'personal_pay.frozen': 'CONFLICT',
    'personal_pay.freeze_unknown': 'SERVICE_UNAVAILABLE',
  },
  output: z.object({ id: idSchema, code: z.string() }),
});
/** How much of it they have paid with by now, all in all. `was`: what they saw before, so that the same press counts once and no other device is overwritten. */
export const PASS_USED = defineProcedure({
  ...base,
  name: 'personal_pay.passes.used',
  method: 'POST',
  path: '/v1/passes/:id/used',
  params: z.object({ id: z.string() }),
  refusals: {
    ...WHO,
    ...INVALID,
    ...NOT_FOUND,
    'personal_pay.pass_not_ready': 'CONFLICT',
    /** More than it is worth. */
    'personal_pay.amount_wrong': 'BAD_REQUEST',
    /** It was changed in between. */
    'personal_pay.pass_changed': 'CONFLICT',
  },
  input: z.object({ was: centsSchema, used: centsSchema }).strict(),
  output: passSchema,
  samples: [
    { verdict: 'accept', input: { was: '0', used: '23.47' } },
    { verdict: 'refuse', input: { used: '23.47' } },
  ],
});
