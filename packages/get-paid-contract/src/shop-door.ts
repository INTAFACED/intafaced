import { defineProcedure } from '@intafaced/contracts/procedure';
import { transactionSchema } from '@intafaced/personal-pay-contract';
import { z } from 'zod';
import { addressSchema, centsSchema, codeSchema, idSchema, instantSchema, offerSchema, titleSchema } from './schemas.js';

/**
 * The door for a web shop. Its computer makes an order with a key of its own, sends whoever buys to the page of that order, and hears when it is paid. The
 * key can make, read and end the orders of one shop. It moves no money: what goes back is signed by the seller, in the app.
 */
export const SHOP_KEY_HEADER = 'x-get-paid-shop-key';
export const shopKeySchema = z.string().regex(/^gpk_[A-Za-z0-9_-]{43}$/, 'not a key');
/** Of each message: `t=<seconds>,v1=<hex>`. `v1` is HMAC-SHA256 over `<t>.<the body>`, and its key is the hex of SHA-256 over `get-paid:hook:<the key>`. */
export const HOOK_SIGNATURE_HEADER = 'x-get-paid-signature';

/** The shop's own number for it. It is paid once under it, however often it is asked for. */
export const orderRefSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/, 'not an order number');
/** Where the shop is: `https://shop.example`, and nothing after it. */
const siteSchema = z.string().max(200);
const pageOfShopSchema = z.string().max(500);

export const shopSchema = z.object({
  id: idSchema,
  name: z.string(),
  site: z.string(),
  hook: z.string().nullable(),
  /** Where its money goes. The shop writes it into the link, so that nobody can put in another one on the way. */
  wallet: addressSchema,
  createdAt: instantSchema,
  endedAt: instantSchema.nullable(),
});
export type Shop = z.infer<typeof shopSchema>;

/**
 * - `open`: nobody has paid it yet.
 * - `busy`: somebody has said yes, and their money isn't there yet.
 * - `received`: it is there, and the network could still take back its newest blocks. Nothing is handed over for it.
 * - `paid`: there for good. It stays so when money goes back: `givenBack` says how much.
 * - `over`: nobody paid it, and nobody can any more.
 */
export const orderStateSchema = z.enum(['open', 'busy', 'received', 'paid', 'over']);
const sum = offerSchema.shape.amount;
export const shopOrderSchema = z.object({
  order: orderRefSchema,
  code: codeSchema,
  title: z.string(),
  amount: sum,
  state: orderStateSchema,
  received: sum,
  givenBack: sum,
  dueAt: instantSchema,
  paidAt: instantSchema.nullable(),
  /** What the seller gives back from: `:id` of `get_paid.backs.create`. */
  payment: idSchema.nullable(),
  transaction: transactionSchema.nullable(),
  to: addressSchema,
  /** It only goes up. What has a lower one is older, whenever it arrives. */
  version: z.number().int(),
  at: instantSchema,
});
export type ShopOrder = z.infer<typeof shopOrderSchema>;
/** `undone`: what had been received is gone again. */
export const shopMessageTypeSchema = z.enum(['order.received', 'order.paid', 'order.undone', 'order.given_back', 'order.over']);
export type ShopMessageType = z.infer<typeof shopMessageTypeSchema>;
/** What a shop is sent. The same `id` is the same message, however often it comes. */
export const shopMessageSchema = z.object({ id: idSchema, type: shopMessageTypeSchema, order: shopOrderSchema });
export type ShopMessage = z.infer<typeof shopMessageSchema>;

const base = { service: 'svc-get-paid', transport: 'http' } as const;
const signedIn = { caller: 'signedIn' } as const;
const open = { caller: 'public' } as const;
const WHO = { 'get_paid.sign_in': 'UNAUTHORIZED' } as const;
const INPUT = { 'get_paid.input_invalid': 'BAD_REQUEST' } as const;
const NOT_FOUND = { 'get_paid.not_found': 'NOT_FOUND' } as const;
const OVER = { 'get_paid.over': 'CONFLICT' } as const;
const KEY = { 'get_paid.shop_key_wrong': 'UNAUTHORIZED' } as const;
const MAKE = { 'get_paid.id_used': 'CONFLICT', 'get_paid.too_many': 'TOO_MANY_REQUESTS' } as const;
/** An address that isn't the shop's, or one that we send nothing to. */
const PLACE = { 'get_paid.site_wrong': 'BAD_REQUEST' } as const;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const nothing = z.object({}).strict().optional();
const nothingSamples = [
  { verdict: 'accept', input: {} },
  { verdict: 'refuse', input: { more: 1 } },
] as const;

/** Lets a web shop ask for money in the name of whoever is signed in. `key` is said once: the same call again has the same shop and null. */
export const SHOPS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.shops.create',
  method: 'POST',
  path: '/v1/shop-keys',
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...MAKE,
    ...PLACE,
    'get_paid.names_unavailable': 'SERVICE_UNAVAILABLE',
    'get_paid.no_wallet': 'PRECONDITION_FAILED',
    /** Where the money is real their own wallet is paid, or none. */
    'get_paid.own_wallet_first': 'PRECONDITION_FAILED',
    'get_paid.over': 'CONFLICT',
    /** Messages go only to shops that whoever runs this service has named. Orders can be read all the same. */
    'get_paid.hook_refused': 'BAD_REQUEST',
    /** Whoever pays reads this name, so nobody's shop is called INTAFACED or Support. */
    'get_paid.name_ours': 'BAD_REQUEST',
  },
  input: z.object({ id: idSchema, name: titleSchema, site: siteSchema, hook: pageOfShopSchema.optional() }).strict(),
  output: z.object({ shop: shopSchema, key: shopKeySchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { id: ID, name: 'Corner Shop', site: 'https://shop.example' } },
    { verdict: 'refuse', input: { id: ID, name: 'Corner Shop' } },
  ],
});
export const SHOPS_READ = defineProcedure({
  ...base,
  name: 'get_paid.shops.read',
  method: 'GET',
  path: '/v1/shop-keys',
  access: signedIn,
  refusals: WHO,
  output: z.object({ shops: z.array(shopSchema) }),
});
/** From here on its key opens nothing. What is open can still be paid, and the shop still hears of it. */
export const SHOP_END = defineProcedure({
  ...base,
  name: 'get_paid.shops.end',
  method: 'POST',
  path: '/v1/shop-keys/:id/end',
  params: z.object({ id: z.string() }),
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND },
  input: nothing,
  output: shopSchema,
  samples: nothingSamples,
});
/** The newest orders of all their web shops, also what nobody paid. */
export const SHOP_ORDERS_READ = defineProcedure({
  ...base,
  name: 'get_paid.shops.orders',
  method: 'GET',
  path: '/v1/shop-orders',
  access: signedIn,
  refusals: WHO,
  output: z.object({
    orders: z.array(shopOrderSchema.extend({ shop: z.object({ id: idSchema, name: z.string() }) })),
  }),
});

const byOrder = z.object({ order: z.string() });
/** An order to be paid once. The same number with the same content is the same order; with other content it is refused. */
export const SHOP_ORDER_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.open.shop.orders.create',
  method: 'POST',
  path: '/v1/open/shop/orders',
  access: open,
  refusals: {
    ...KEY,
    ...INPUT,
    ...MAKE,
    ...PLACE,
    'get_paid.amount_zero': 'BAD_REQUEST',
    /** The wallet that its money was to go to isn't the seller's any more. */
    'get_paid.no_wallet': 'PRECONDITION_FAILED',
    'get_paid.account_unseen': 'SERVICE_UNAVAILABLE',
  },
  input: z
    .object({
      order: orderRefSchema,
      title: titleSchema,
      amount: centsSchema,
      /** How long it can be paid: up to three days. */
      minutes: z.number().int().min(15).max(4_320),
      /** Where whoever has paid goes on. It lies on `site`. */
      back: pageOfShopSchema.optional(),
    })
    .strict(),
  output: shopOrderSchema,
  samples: [
    { verdict: 'accept', input: { order: '1042', title: 'Order 1042', amount: '49.90', minutes: 60 } },
    { verdict: 'refuse', input: { order: '1042', title: 'Order 1042', amount: '49.905', minutes: 60 } },
    { verdict: 'refuse', input: { order: '10 42', title: 'Order 1042', amount: '49.90', minutes: 60 } },
    { verdict: 'refuse', input: { order: '1042', title: 'Order 1042', amount: '49.90', minutes: 5 } },
  ],
});
export const SHOP_ORDER_READ = defineProcedure({
  ...base,
  name: 'get_paid.open.shop.orders.read',
  method: 'GET',
  path: '/v1/open/shop/orders/:order',
  params: byOrder,
  access: open,
  refusals: { ...KEY, ...NOT_FOUND },
  output: shopOrderSchema,
});
/** Nobody can pay it from here on. Refused while somebody is paying it, and once it is paid. */
export const SHOP_ORDER_END = defineProcedure({
  ...base,
  name: 'get_paid.open.shop.orders.end',
  method: 'POST',
  path: '/v1/open/shop/orders/:order/end',
  params: byOrder,
  access: open,
  refusals: { ...KEY, ...INPUT, ...NOT_FOUND, ...OVER },
  input: nothing,
  output: shopOrderSchema,
  samples: nothingSamples,
});
