import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  actingSchema,
  addressSchema,
  amountSchema,
  beginSchema,
  cowOrderSchema,
  deskSchema,
  fields,
  hashSchema,
  hexSchema,
  linkedSchema,
  orderSchema,
  orderUidSchema,
  outcomeSchema,
  quoteSchema,
  stepSchema,
  termsSchema,
  typedDataSchema,
  tradesSchema,
  walletSchema,
} from './schemas.js';

const service = 'svc-onchain-desk';
/**
 * The front door says who is signed in (`/api/onchain` there). It never stands for the signature of the wallet, which every order needs as well.
 */
const access = { caller: 'person' } as const;

const BUSY = { 'onchain_desk.too_many_requests': 'TOO_MANY_REQUESTS', 'onchain_desk.sign_in': 'UNAUTHORIZED' } as const;
/** The person has not proven this wallet to be theirs. The same answer whether somebody else has or nobody. */
const OWN = { 'onchain_desk.wallet_not_yours': 'FORBIDDEN', 'onchain_desk.wallet_invalid': 'BAD_REQUEST' } as const;
const CHAIN = { 'onchain_desk.chain_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const BOOK = { 'onchain_desk.order_book_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const PAIR = {
  'onchain_desk.token_not_listed': 'BAD_REQUEST',
  'onchain_desk.same_token': 'BAD_REQUEST',
  'onchain_desk.amount_invalid': 'BAD_REQUEST',
} as const;
const PRICE = {
  'onchain_desk.price_off_market': 'CONFLICT',
  'onchain_desk.no_fresh_price': 'SERVICE_UNAVAILABLE',
} as const;

/** Nothing new is ordered for somebody who froze their account, nor while nobody can say whether they did. What is there can always be ended. */
const FROZEN = { 'onchain_desk.frozen': 'FORBIDDEN', 'onchain_desk.freeze_unknown': 'SERVICE_UNAVAILABLE' } as const;

/** The last transaction of this wallet is not counted yet, so amounts worked out now would be wrong. */
const COUNTING = { 'onchain_desk.still_counting': 'CONFLICT' } as const;

const WALLET = '0x68219a50A2Afac8384FA746D9Cc8baE08E25eADD';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const SIGNATURE = `0x${'11'.repeat(65)}`;
const HASH = `0x${'22'.repeat(32)}`;

export const DESK_READ = defineProcedure({
  name: 'onchain_desk.desk.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/desk',
  access,
  refusals: BUSY,
  output: deskSchema,
});

export const WALLETS_LIST = defineProcedure({
  name: 'onchain_desk.wallets.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/wallets',
  access,
  refusals: BUSY,
  output: linkedSchema,
});

/** What the wallet signs to prove that it belongs to the signed-in person. It is worth ten minutes and can move nothing. */
export const WALLET_PROOF_START = defineProcedure({
  name: 'onchain_desk.wallets.proof',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/proof',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, 'onchain_desk.wallet_invalid': 'BAD_REQUEST' },
  output: z.object({ typedData: typedDataSchema, at: fields.seconds }),
});

/** Whoever holds the key owns the wallet, so the newest proof counts: a wallet that is proven in another account leaves this one. */
export const WALLET_PROVE = defineProcedure({
  name: 'onchain_desk.wallets.prove',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/prove',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: {
    ...BUSY,
    'onchain_desk.wallet_invalid': 'BAD_REQUEST',
    'onchain_desk.signature_invalid': 'BAD_REQUEST',
    'onchain_desk.proof_expired': 'CONFLICT',
  },
  input: z.object({ at: fields.seconds, signature: hexSchema }),
  output: linkedSchema,
  samples: [
    { verdict: 'accept', input: { at: 1_798_600_000, signature: SIGNATURE } },
    { verdict: 'refuse', input: { signature: SIGNATURE } },
  ],
});

/** Practice only: puts test coins, and test ETH for the network's fees, into the wallet. Asked again on the same day it gives nothing more. */
export const PRACTICE_MONEY = defineProcedure({
  name: 'onchain_desk.wallets.practice_money',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/practice-money',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...OWN, ...CHAIN, 'onchain_desk.not_practice': 'NOT_FOUND' },
  output: z.object({ given: z.boolean() }),
});

export const QUOTES_CREATE = defineProcedure({
  name: 'onchain_desk.quotes.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/quotes',
  access,
  refusals: { ...BUSY, ...OWN, ...CHAIN, ...BOOK, ...PAIR, ...PRICE, 'onchain_desk.no_route': 'CONFLICT' },
  input: z.object({
    wallet: addressSchema,
    sellToken: addressSchema,
    buyToken: addressSchema,
    sellAmount: amountSchema,
    slippageBps: z.number().int().min(0).max(1_000),
  }),
  output: quoteSchema,
  samples: [
    { verdict: 'accept', input: { wallet: WALLET, sellToken: USDC, buyToken: WETH, sellAmount: '100', slippageBps: 50 } },
    { verdict: 'refuse', input: { wallet: WALLET, sellToken: USDC, buyToken: WETH, sellAmount: 100, slippageBps: 50 } },
  ],
});

/** What to approve and what to sign. Nothing is stored and nothing is sent. */
export const ORDERS_DRAFT = defineProcedure({
  name: 'onchain_desk.orders.draft',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders/draft',
  access,
  refusals: {
    ...COUNTING,
    ...FROZEN,
    ...BUSY,
    ...OWN,
    ...CHAIN,
    ...PAIR,
    ...PRICE,
    'onchain_desk.insufficient_balance': 'CONFLICT',
    'onchain_desk.contract_wallet': 'BAD_REQUEST',
    'onchain_desk.too_many_orders': 'CONFLICT',
  },
  input: z.object({
    wallet: addressSchema,
    sellToken: addressSchema,
    buyToken: addressSchema,
    sellAmount: amountSchema,
    /** The least the customer accepts: from a quote for a swap, their own price for a limit order. */
    atLeast: amountSchema,
    validForSeconds: z.number().int().min(120).max(31_536_000),
    after: fields.after,
  }),
  output: z.object({
    uid: orderUidSchema,
    terms: termsSchema,
    order: cowOrderSchema,
    typedData: typedDataSchema,
    steps: z.array(stepSchema),
  }),
  samples: [
    {
      verdict: 'accept',
      input: { wallet: WALLET, sellToken: USDC, buyToken: WETH, sellAmount: '100', atLeast: '0.05', validForSeconds: 600 },
    },
    {
      verdict: 'refuse',
      input: { wallet: WALLET, sellToken: USDC, buyToken: WETH, sellAmount: '100', atLeast: '0.05', validForSeconds: 5 },
    },
  ],
});

/** The signed order. The same order again gives the same answer: the order's own number is the key. */
export const ORDERS_SUBMIT = defineProcedure({
  name: 'onchain_desk.orders.submit',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders',
  access,
  refusals: {
    ...FROZEN,
    ...BUSY,
    ...OWN,
    ...CHAIN,
    ...PAIR,
    ...PRICE,
    'onchain_desk.signature_invalid': 'BAD_REQUEST',
    'onchain_desk.not_our_order': 'BAD_REQUEST',
    'onchain_desk.validity_refused': 'BAD_REQUEST',
    'onchain_desk.insufficient_balance': 'CONFLICT',
    'onchain_desk.not_approved': 'CONFLICT',
    'onchain_desk.contract_wallet': 'BAD_REQUEST',
    'onchain_desk.too_many_orders': 'CONFLICT',
    'onchain_desk.put_away': 'CONFLICT',
  },
  input: z.object({ wallet: addressSchema, order: cowOrderSchema, signature: hexSchema }),
  output: orderSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        wallet: WALLET,
        signature: SIGNATURE,
        order: {
          sellToken: USDC,
          buyToken: WETH,
          receiver: WALLET,
          sellAmount: '100000000',
          buyAmount: '50000000000000000',
          validTo: 1_800_000_000,
          appData: HASH,
          feeAmount: '0',
          kind: 'sell',
          partiallyFillable: false,
          sellTokenBalance: 'erc20',
          buyTokenBalance: 'erc20',
        },
      },
    },
    { verdict: 'refuse', input: { wallet: WALLET, signature: SIGNATURE } },
  ],
});

/**
 * "What happened with this key?", for when an answer got lost on its way. The key is the `uid` or `planId` of the draft. Asking changes nothing,
 * and the same signed order sent again is the same order.
 */
export const OUTCOME_READ = defineProcedure({
  name: 'onchain_desk.outcomes.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/wallets/:wallet/outcomes/:key',
  params: z.object({ wallet: z.string(), key: z.string() }),
  access,
  refusals: { ...BUSY, ...OWN, 'onchain_desk.key_invalid': 'BAD_REQUEST' },
  output: outcomeSchema,
});

export const ORDER_READ = defineProcedure({
  name: 'onchain_desk.orders.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/orders/:uid',
  params: z.object({ uid: z.string() }),
  access,
  refusals: { ...BUSY, 'onchain_desk.order_not_found': 'NOT_FOUND' },
  output: orderSchema,
});

/** What to sign to cancel through CoW's order book, and the transaction that makes the order impossible on the chain. */
export const ORDER_CANCEL_START = defineProcedure({
  name: 'onchain_desk.orders.cancellation',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders/:uid/cancellation',
  params: z.object({ uid: z.string() }),
  access,
  refusals: { ...BUSY, 'onchain_desk.order_not_found': 'NOT_FOUND', 'onchain_desk.order_closed': 'CONFLICT' },
  output: z.object({ typedData: typedDataSchema, onChain: stepSchema }),
});

export const ORDER_CANCEL = defineProcedure({
  name: 'onchain_desk.orders.cancel',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders/:uid/cancel',
  params: z.object({ uid: z.string() }),
  access,
  refusals: {
    ...BUSY,
    'onchain_desk.order_not_found': 'NOT_FOUND',
    'onchain_desk.order_closed': 'CONFLICT',
    'onchain_desk.signature_invalid': 'BAD_REQUEST',
  },
  input: z.object({ signature: hexSchema }),
  output: orderSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNATURE } },
    { verdict: 'refuse', input: {} },
  ],
});

const PLAN = {
  ...FROZEN,
  ...BUSY,
  ...OWN,
  ...COUNTING,
  ...CHAIN,
  ...BOOK,
  ...PAIR,
  'onchain_desk.no_fresh_price': 'SERVICE_UNAVAILABLE',
  'onchain_desk.schedule_invalid': 'BAD_REQUEST',
  /** An earlier one can't trade, because its permission is gone. A new one would give that back, so the earlier one is stopped first. */
  'onchain_desk.stop_earlier_first': 'CONFLICT',
  'onchain_desk.price_off_market': 'CONFLICT',
} as const;

/** The transactions that start a repeated order. The customer's wallet sends them; from then on it runs without us. */
export const REPEAT_DRAFT = defineProcedure({
  name: 'onchain_desk.plans.draft_repeat',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/plans/repeat',
  access,
  refusals: { ...PLAN, 'onchain_desk.repeat_unavailable': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    wallet: addressSchema,
    sellToken: addressSchema,
    buyToken: addressSchema,
    sellPerPart: amountSchema,
    parts: z.number().int().min(1).max(1_000),
    everySeconds: z.number().int().min(300).max(31_536_000),
    openForSeconds: z.number().int().min(300).max(86_400),
    toleranceBps: fields.bps,
    /** Unix seconds; blank starts it ten minutes from now: time to look, and to send the transactions. */
    firstAt: fields.seconds.nullable(),
    /** The least any part may bring. Blank: a quarter of what it is worth today, so that a wrong price cannot give it away. */
    leastPerPart: amountSchema.nullable(),
    after: fields.after,
  }),
  output: z.object({
    planId: hashSchema,
    terms: termsSchema,
    leastPerPart: amountSchema,
    firstAt: fields.seconds,
    steps: z.array(stepSchema),
  }),
  samples: [
    {
      verdict: 'accept',
      input: {
        wallet: WALLET,
        sellToken: USDC,
        buyToken: WETH,
        sellPerPart: '100',
        parts: 4,
        everySeconds: 604_800,
        openForSeconds: 3_600,
        toleranceBps: 100,
        firstAt: null,
        leastPerPart: null,
      },
    },
    { verdict: 'refuse', input: { wallet: WALLET, sellToken: USDC, buyToken: WETH, sellPerPart: '100', parts: 0 } },
  ],
});

/**
 * The transactions that place a stop: once the Chainlink price is at the trigger, it sells everything or nothing. No guarantee: when the
 * price jumps below the least amount, nobody takes it, or Chainlink has no fresh price of one of the two, it does not sell.
 */
export const STOP_DRAFT = defineProcedure({
  name: 'onchain_desk.plans.draft_stop',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/plans/stop',
  access,
  refusals: { ...PLAN, 'onchain_desk.stop_unavailable': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    wallet: addressSchema,
    sellToken: addressSchema,
    buyToken: addressSchema,
    sellAmount: amountSchema,
    /** Bought tokens for one sold token. */
    trigger: amountSchema,
    /** How far below the trigger it may still sell. */
    slippageBps: z.number().int().min(1).max(5_000),
    validForSeconds: z.number().int().min(3_600).max(31_536_000),
    after: fields.after,
  }),
  output: z.object({ planId: hashSchema, terms: termsSchema, steps: z.array(stepSchema) }),
  samples: [
    {
      verdict: 'accept',
      input: {
        wallet: WALLET,
        sellToken: WETH,
        buyToken: USDC,
        sellAmount: '1',
        trigger: '1800',
        slippageBps: 300,
        validForSeconds: 2_592_000,
      },
    },
    { verdict: 'refuse', input: { wallet: WALLET, sellToken: WETH, buyToken: USDC, sellAmount: '1', trigger: '1800' } },
  ],
});

/** The transactions that end an order for good and lower the approval. An order that was made somewhere else is ended in the same way. */
export const PLAN_STOP = defineProcedure({
  name: 'onchain_desk.plans.stop',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/plans/:id/stop',
  params: z.object({ id: z.string() }),
  access,
  refusals: { ...BUSY, ...CHAIN, ...COUNTING, ...OWN, 'onchain_desk.plan_not_found': 'NOT_FOUND' },
  /** Whose order: the number alone does not say, because anybody can agree to the same order. */
  input: z.object({ wallet: addressSchema, after: fields.after }),
  output: z.object({ steps: z.array(stepSchema) }),
  samples: [
    { verdict: 'accept', input: { wallet: WALLET } },
    { verdict: 'refuse', input: {} },
  ],
});

/** For the switch that stops everything: what still acts by itself in the wallets this person has proven. A wallet that can't be read is never off. */
export const ACTING_READ = defineProcedure({
  name: 'onchain_desk.acting.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/acting',
  access,
  refusals: BUSY,
  output: actingSchema,
});

/**
 * Ends all of that in one wallet. `steps` is one transaction, up to 40 orders at once, and from then on none of them trades. `tidy` lowers what CoW
 * may take to what is still needed, one transaction for each coin. Nothing trades if they are left out. Stops that protect stay.
 */
export const ACTING_END = defineProcedure({
  name: 'onchain_desk.acting.end',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/acting/end',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...CHAIN, ...COUNTING, ...OWN },
  /** `elsewhere`: the orders of other apps in this order account end as well. Nobody here knows what they do: one may be a stop. */
  input: z.object({ after: fields.after, elsewhere: z.boolean().optional() }),
  output: z.object({ ends: z.array(hashSchema), steps: z.array(stepSchema), tidy: z.array(stepSchema) }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { elsewhere: true } },
    { verdict: 'refuse', input: { elsewhere: 'yes' } },
  ],
});

/**
 * Said before the first transaction of an order goes out, and again before the one that places it. The same one again changes nothing. `put_away`: its
 * owner did that meanwhile, maybe on another device, so nothing more of it may go out.
 */
export const ORDER_BEGIN = defineProcedure({
  name: 'onchain_desk.begun.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/begun',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: {
    ...FROZEN,
    ...BUSY,
    ...OWN,
    ...PAIR,
    'onchain_desk.validity_refused': 'BAD_REQUEST',
    'onchain_desk.too_many_orders': 'CONFLICT',
    'onchain_desk.put_away': 'CONFLICT',
    'onchain_desk.order_is_there': 'CONFLICT',
    'onchain_desk.open_elsewhere': 'CONFLICT',
    'onchain_desk.app_old': 'CONFLICT',
  },
  input: beginSchema,
  output: z.object({ kept: z.literal(true) }),
  samples: [
    {
      verdict: 'accept',
      input: {
        id: HASH,
        kind: 'repeat',
        sellToken: USDC,
        buyToken: WETH,
        sellAmount: '50',
        parts: 4,
        everySeconds: 604_800,
        price: null,
        validForSeconds: 1_818_000,
        endsAt: 1_800_000_000,
        opens: false,
      },
    },
    { verdict: 'refuse', input: { id: HASH, kind: 'repeat', signature: SIGNATURE } },
  ],
});

/**
 * Its owner doesn't want it any more. A signed order that was put away is never taken afterwards. `order_is_there`: it was placed already, so it is stopped
 * instead. `mayStillCome`: a wallet was asked for its last transaction before, and one that was confirmed there can still arrive.
 */
export const ORDER_PUT_AWAY = defineProcedure({
  name: 'onchain_desk.begun.away',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/begun/:id/away',
  params: z.object({ wallet: z.string(), id: z.string() }),
  access,
  refusals: { ...BUSY, ...OWN, 'onchain_desk.order_is_there': 'CONFLICT' },
  output: z.object({ away: z.literal(true), mayStillCome: z.boolean().default(false) }),
});

/**
 * Sets what CoW may fetch to exactly what the running orders need, up or down. `nothing` takes it all away: the orders stay, and none of
 * them can trade. No steps when it is right already.
 */
export const APPROVAL_DRAFT = defineProcedure({
  name: 'onchain_desk.wallets.approve',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/approval',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...CHAIN, ...COUNTING, ...OWN },
  input: z.object({ to: z.enum(['needed', 'nothing']), after: fields.after }),
  output: z.object({ steps: z.array(stepSchema) }),
  samples: [
    { verdict: 'accept', input: { to: 'nothing' } },
    { verdict: 'refuse', input: { to: 'everything' } },
  ],
});

export const WITHDRAW_DRAFT = defineProcedure({
  name: 'onchain_desk.wallets.withdraw',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/wallets/:wallet/withdrawal',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...CHAIN, ...COUNTING, ...OWN, 'onchain_desk.nothing_waiting': 'CONFLICT', 'onchain_desk.other_app': 'CONFLICT' },
  /** `othersAreDone`: the customer knows that orders made with other apps from this account are over. We can't. */
  input: z.object({ after: fields.after, othersAreDone: z.boolean().optional() }),
  output: z.object({ steps: z.array(stepSchema) }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { after: -1 } },
  ],
});

export const WALLET_READ = defineProcedure({
  name: 'onchain_desk.wallets.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/wallets/:wallet',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...CHAIN, ...OWN },
  output: walletSchema,
});

/** What traded for this wallet, from its first order on: the wallet's own answer leaves out the older parts of a long order. */
export const WALLET_TRADES = defineProcedure({
  name: 'onchain_desk.wallets.trades',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/wallets/:wallet/trades',
  params: z.object({ wallet: z.string() }),
  access,
  refusals: { ...BUSY, ...OWN },
  output: tradesSchema,
});
