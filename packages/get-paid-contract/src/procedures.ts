import { defineProcedure } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import {
  bookSchema,
  addressSchema,
  amountSchema,
  backSchema,
  backToSignSchema,
  backWaitsSchema,
  cardSaleSchema,
  counterSaleSchema,
  walletCardSaleSchema,
  centsSchema,
  arrivedSchema,
  chatSchema,
  codeSchema,
  everySchema,
  groupSchema,
  idSchema,
  instantSchema,
  lineSchema,
  memberSchema,
  morningSchema,
  myTradingSchema,
  MOST_BROUGHT,
  MOST_LINES,
  offerSchema,
  pageSchema,
  paidIntoSchema,
  purchaseSchema,
  purchaseToSignSchema,
  refSchema,
  movedSchema,
  saleSchema,
  signaturesSchema,
  signatureSchema,
  titleSchema,
  toSendSchema,
  wordsSchema,
} from './schemas.js';

/**
 * Behind the front door's `/api/get-paid`. What a leader does is one signed-in person's, and what isn't theirs answers `not_found`.
 *
 * What a buyer does comes twice: once for whoever is signed in, and once under `/v1/open/` for anybody at all. There a purchase belongs to whoever has
 * the key that their browser made for it (`x-get-paid-key`), and to nobody else. The code of a page opens the page and never a purchase.
 */
const base = { service: 'svc-get-paid', transport: 'http' } as const;
const signedIn = { caller: 'signedIn' } as const;
const open = { caller: 'public' } as const;
const byId = z.object({ id: z.string() });
const byCode = z.object({ code: z.string() });

const INPUT = { 'get_paid.input_invalid': 'BAD_REQUEST' } as const;
const WHO = { 'get_paid.sign_in': 'UNAUTHORIZED' } as const;
const NOT_FOUND = { 'get_paid.not_found': 'NOT_FOUND' } as const;
const NAMES = { 'get_paid.names_unavailable': 'SERVICE_UNAVAILABLE', 'get_paid.no_wallet': 'PRECONDITION_FAILED' } as const;
const NETWORK = { 'get_paid.network_unseen': 'SERVICE_UNAVAILABLE' } as const;
const MAKE = { 'get_paid.id_used': 'CONFLICT', 'get_paid.amount_zero': 'BAD_REQUEST', 'get_paid.too_many': 'TOO_MANY_REQUESTS' } as const;
const SIGNATURE = { 'get_paid.signature_wrong': 'BAD_REQUEST', 'get_paid.signatures_missing': 'BAD_REQUEST' } as const;
const OVER = { 'get_paid.over': 'CONFLICT' } as const;
/** Their own wallet sends it, and has none of the network's coins for the fee. */
const FEE = { 'get_paid.no_fee': 'CONFLICT' } as const;
/** Two founders open real money, and nobody else. */
const REAL = { 'get_paid.real_money_shut': 'FORBIDDEN' } as const;
/** Where the money is real a wallet that the app made is paid by no link, because nothing could go back out of it. */
const OWN_FIRST = { 'get_paid.own_wallet_first': 'PRECONDITION_FAILED' } as const;
/** What came into it all the same goes back only by its seller's own hand. */
const BY_HAND = { 'get_paid.refund_by_hand': 'CONFLICT' } as const;
/** And it pays by none. */
const MADE = { 'get_paid.made_wallet': 'CONFLICT' } as const;
const BUY = {
  ...REAL,
  ...MADE,
  ...INPUT,
  ...NOT_FOUND,
  ...NETWORK,
  ...MAKE,
  /** Its leader takes nobody new, it is paid already, or its doorman can't let anybody in. */
  'get_paid.shut': 'CONFLICT',
  'get_paid.yourself': 'BAD_REQUEST',
  'get_paid.not_enough': 'CONFLICT',
  /** They have this already. `id` of it is in their list. */
  'get_paid.have_it': 'CONFLICT',
  /** A sale at a till is over in minutes, a kept place belongs to one wallet, and where the money is real a page makes no wallet. */
  'get_paid.no_exchange': 'CONFLICT',
  /** Where the money is real: nobody can say right now whose this wallet is, so nothing is handed out to sign. */
  'get_paid.account_unseen': 'SERVICE_UNAVAILABLE',
} as const;
const SIGN = {
  ...REAL,
  ...MADE,
  ...INPUT,
  ...NOT_FOUND,
  ...NETWORK,
  ...SIGNATURE,
  ...OVER,
  'get_paid.not_enough': 'CONFLICT',
  /** The same wallet signed another one of these a moment ago. */
  'get_paid.have_it': 'CONFLICT',
  /** An address that a page made has to be nobody's wallet here. */
  'get_paid.no_exchange': 'CONFLICT',
} as const;
/** They stopped payments from the wallet that the app gave them, or no more can leave it in a day. */
const WARD = { 'get_paid.wallet_off': 'CONFLICT', 'get_paid.over_day': 'CONFLICT' } as const;
/** Whoever froze everything of theirs signs nothing new away. `account_unseen`: nobody can say right now whether they have, so nothing is signed either. */
const FREEZE = {
  'get_paid.frozen': 'CONFLICT',
  'get_paid.account_unseen': 'SERVICE_UNAVAILABLE',
  /** Payments are paused for everybody. What is signed waits, and goes or runs out. */
  'get_paid.stopped': 'SERVICE_UNAVAILABLE',
} as const;
/** It fell due while their account was frozen, and this yes is from before. */
const HELD = { 'get_paid.held_back': 'CONFLICT' } as const;
/** The wallet that the app gave somebody pays from their account, where they see it and can stop it. */
const ACCOUNT = { 'get_paid.account_wallet': 'CONFLICT' } as const;
const STOP = { ...INPUT, ...NOT_FOUND, ...SIGNATURE, ...OVER } as const;
const CHAT = { 'get_paid.chat_unset': 'SERVICE_UNAVAILABLE', 'get_paid.chat_unseen': 'SERVICE_UNAVAILABLE' } as const;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const SIGNED = `0x${'11'.repeat(65)}`;
const WALLET = '0x68219a50A2Afac8384FA746D9Cc8baE08E25eADD';
const signatures = z.object({ signatures: signaturesSchema }).strict();
const signaturesSamples = [
  { verdict: 'accept', input: { signatures: [{ id: ID, signature: SIGNED }] } },
  { verdict: 'refuse', input: { signatures: [] } },
] as const;
/** `payNow`: they saw that it was kept back in a freeze, and want it now. A first yes that comes late doesn't say so. */
const yes = z.object({ signatures: signaturesSchema, payNow: z.literal(true).optional() }).strict();
const nothing = z.object({}).strict().optional();
const nothingSamples = [
  { verdict: 'accept', input: {} },
  { verdict: 'refuse', input: { more: 1 } },
] as const;

// What a leader does.

export const MORNING_READ = defineProcedure({
  ...base,
  name: 'get_paid.morning.read',
  method: 'GET',
  /** `?since=` an instant. Without it: the last 24 hours. */
  path: '/v1/morning',
  access: signedIn,
  refusals: WHO,
  output: morningSchema,
});

/** A leader shows what they made with the wallet they trade with. That wallet has signed `tradingData` less than ten minutes ago. */
export const TRADING_SHOW = defineProcedure({
  ...base,
  name: 'get_paid.trading.show',
  method: 'POST',
  path: '/v1/trading',
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...OVER,
    'get_paid.names_unavailable': 'SERVICE_UNAVAILABLE',
    'get_paid.signature_wrong': 'BAD_REQUEST',
    'get_paid.too_many': 'TOO_MANY_REQUESTS',
    /** Nobody reads the exchange here. */
    'get_paid.trading_unset': 'PRECONDITION_FAILED',
  },
  input: z.object({ wallet: addressSchema, at: z.number().int().positive(), signature: signatureSchema }).strict(),
  output: myTradingSchema,
  samples: [
    { verdict: 'accept', input: { wallet: WALLET, at: 1_798_700_000, signature: `0x${'11'.repeat(65)}` } },
    { verdict: 'refuse', input: { wallet: WALLET, at: 1_798_700_000 } },
  ],
});
/** Where they are paid and what waits to change it, and nothing else of their sales: Home asks this of everybody again and again. */
export const PAID_INTO_READ = defineProcedure({
  ...base,
  name: 'get_paid.paid_into.read',
  method: 'GET',
  path: '/v1/paid-into',
  access: signedIn,
  refusals: WHO,
  output: paidIntoSchema,
});
/**
 * They want to be paid into this wallet of theirs, which has signed `paidIntoData` less than ten minutes ago. It counts a day later (`next`), and then older
 * links say that they are old. Whoever has sold nothing yet is paid into it at once.
 */
export const PAID_INTO_SET = defineProcedure({
  ...base,
  name: 'get_paid.paid_into.set',
  method: 'POST',
  path: '/v1/paid-into',
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...OVER,
    ...FREEZE,
    'get_paid.names_unavailable': 'SERVICE_UNAVAILABLE',
    'get_paid.signature_wrong': 'BAD_REQUEST',
    ...OWN_FIRST,
    /** It is the wallet of another account here, which pays and freezes by itself. */
    'get_paid.wallet_theirs': 'CONFLICT',
  },
  input: z.object({ wallet: addressSchema, at: z.number().int().positive(), signature: signatureSchema }).strict(),
  output: paidIntoSchema,
  samples: [
    { verdict: 'accept', input: { wallet: WALLET, at: 1_798_700_000, signature: SIGNED } },
    { verdict: 'refuse', input: { wallet: WALLET, at: 1_798_700_000 } },
  ],
});
/** Into the wallet that the app gave them again, which waits the same day. `id`: of this press, so that one that comes twice asks once. */
export const PAID_INTO_OURS = defineProcedure({
  ...base,
  name: 'get_paid.paid_into.ours',
  method: 'POST',
  path: '/v1/paid-into/ours',
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NAMES, ...FREEZE, ...OWN_FIRST },
  input: z.object({ id: idSchema.optional() }).strict(),
  output: paidIntoSchema,
  samples: [
    { verdict: 'accept', input: { id: ID } },
    { verdict: 'refuse', input: { id: 'x' } },
  ],
});
/** The wallet of before has signed `agreeData` for this change, so it counts at once. */
export const PAID_INTO_AGREE = defineProcedure({
  ...base,
  name: 'get_paid.paid_into.agree',
  method: 'POST',
  path: '/v1/paid-into/agree',
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...OVER,
    ...FREEZE,
    ...NOT_FOUND,
    'get_paid.names_unavailable': 'SERVICE_UNAVAILABLE',
    'get_paid.signature_wrong': 'BAD_REQUEST',
  },
  input: z.object({ id: idSchema, signature: signatureSchema }).strict(),
  output: paidIntoSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, signature: SIGNED } },
    { verdict: 'refuse', input: { id: ID } },
  ],
});
/** This change never counts. Also somebody whose account is frozen can say so. One that counts already is refused. */
export const PAID_INTO_STOP = defineProcedure({
  ...base,
  name: 'get_paid.paid_into.stop',
  method: 'POST',
  path: '/v1/paid-into/stop',
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...OVER, ...NOT_FOUND },
  input: z.object({ id: idSchema }).strict(),
  output: paidIntoSchema,
  samples: [
    { verdict: 'accept', input: { id: ID } },
    { verdict: 'refuse', input: {} },
  ],
});
/** None of their links takes a payment until they say so. What a member has signed before goes on. */
export const LINKS_PAUSE = defineProcedure({
  ...base,
  name: 'get_paid.links.pause',
  method: 'POST',
  path: '/v1/links/pause',
  access: signedIn,
  refusals: { ...WHO, ...INPUT },
  input: z.object({ paused: z.boolean() }).strict(),
  output: paidIntoSchema,
  samples: [
    { verdict: 'accept', input: { paused: true } },
    { verdict: 'refuse', input: {} },
  ],
});
const offerInput = z
  .object({
    id: idSchema,
    title: titleSchema,
    amount: amountSchema,
    kind: z.enum(['once', 'invoice', 'member', 'sale']),
    every: everySchema.optional(),
    freeDays: z.number().int().min(0).max(90).default(0),
    group: idSchema.optional(),
    /** For an invoice. Its lines have to come to `amount`, to the last cent. */
    to: titleSchema.optional(),
    lines: z.array(lineSchema).min(1).max(MOST_LINES).optional(),
    dueAt: instantSchema.optional(),
    /** For a sale: the name over the door. How long it can be paid, the service says. */
    shop: titleSchema.optional(),
  })
  .strict()
  .refine((o) => (o.kind === 'member') === (o.every !== undefined), 'a membership says how often it is paid, and nothing else does')
  .refine((o) => o.kind === 'member' || (o.group === undefined && o.freeDays === 0), 'only a membership has a group or free days')
  .refine(
    (o) => (o.kind === 'invoice') === (o.to !== undefined && o.lines !== undefined && o.dueAt !== undefined),
    'an invoice says whom, for what and until when',
  )
  .refine((o) => o.kind === 'sale' || o.shop === undefined, 'only a sale has a shop');
/** Something to sell, and its link. The same call again gives the same one. */
export const OFFERS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.offers.create',
  method: 'POST',
  path: '/v1/offers',
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...NAMES,
    ...MAKE,
    ...NOT_FOUND,
    ...OVER,
    ...OWN_FIRST,
    'get_paid.lines_do_not_add_up': 'BAD_REQUEST',
    'get_paid.whole_cents': 'BAD_REQUEST',
    'get_paid.practice_only': 'BAD_REQUEST',
  },
  checks: {
    fits_its_kind: {
      at: 'input',
      says: 'a membership says how often it is paid and may have a group and free days, an invoice says whom, for what and until when, a sale may say in which shop, and one payment has none of these',
    },
  },
  input: offerInput,
  output: offerSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, title: 'Alpha group', amount: '50', kind: 'member', every: 'month' } },
    { verdict: 'accept', input: { id: ID, title: 'One hour', amount: '120', kind: 'once' } },
    { verdict: 'accept', input: { id: ID, title: 'Flat white', amount: '4.50', kind: 'sale', shop: 'Corner Café' } },
    { verdict: 'refuse', input: { id: ID, title: 'Alpha group', amount: 50, kind: 'member', every: 'month' } },
    { verdict: 'refuse', by: 'fits_its_kind', input: { id: ID, title: 'Alpha group', amount: '50', kind: 'member' } },
    { verdict: 'refuse', by: 'fits_its_kind', input: { id: ID, title: 'One hour', amount: '120', kind: 'once', shop: 'Corner Café' } },
    { verdict: 'refuse', by: 'fits_its_kind', input: { id: ID, title: 'A bill', amount: '50', kind: 'invoice' } },
  ],
});
/** A new price holds for everybody who signs from now on. Whoever signed a lower one keeps it; a higher one isn't charged any more. */
export const OFFER_CHANGE = defineProcedure({
  ...base,
  name: 'get_paid.offers.change',
  method: 'POST',
  path: '/v1/offers/:id',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER, 'get_paid.amount_zero': 'BAD_REQUEST' },
  input: z.union([
    z.object({ amount: amountSchema }).strict(),
    z.object({ state: z.enum(['open', 'closed', 'ended']) }).strict(),
    z.object({ group: idSchema }).strict(),
  ]),
  output: offerSchema,
  samples: [
    { verdict: 'accept', input: { amount: '40' } },
    { verdict: 'accept', input: { state: 'closed' } },
    { verdict: 'refuse', input: { amount: '40', state: 'closed' } },
  ],
});
/** The seller's wallet says itself what it asks for (`offerData`). Once: what is signed for stays as it is. */
export const OFFER_SIGN = defineProcedure({
  ...base,
  name: 'get_paid.offers.sign',
  method: 'POST',
  path: '/v1/offers/:id/signed',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER, 'get_paid.signature_wrong': 'BAD_REQUEST' },
  input: z.object({ signature: signatureSchema }).strict(),
  output: offerSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'refuse', input: {} },
  ],
});
/** One thing they sell, by the code of its link, with every payment of it. */
export const SALE_READ = defineProcedure({
  ...base,
  name: 'get_paid.sales.read',
  method: 'GET',
  path: '/v1/sales/:code',
  params: byCode,
  access: signedIn,
  refusals: { ...WHO, ...NOT_FOUND },
  output: saleSchema,
});
/** They say what dollars were for that came to their wallet by themselves (`Sale.loose`). The same call again says the same. */
export const BY_HAND_TAKE = defineProcedure({
  ...base,
  name: 'get_paid.sales.by_hand',
  method: 'POST',
  path: '/v1/sales/:code/by-hand',
  params: byCode,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER },
  /** `stray`: for nothing that they sell here. Then it can go back like anything that came without a purchase. */
  input: z
    .object({ tx: z.string().regex(/^0x[0-9a-fA-F]{64}$/), log: z.number().int().nonnegative(), as: z.enum(['paid', 'stray']) })
    .strict(),
  output: z.object({ payment: idSchema }),
  samples: [
    { verdict: 'accept', input: { tx: `0x${'ab'.repeat(32)}`, log: 3, as: 'paid' } },
    { verdict: 'refuse', input: { tx: '0xab', log: 3, as: 'paid' } },
  ],
});
/** Every payment that came and every refund that went between two moments, in Unix seconds; the second one isn't in it any more. */
export const BOOK_READ = defineProcedure({
  ...base,
  name: 'get_paid.book.read',
  method: 'GET',
  path: '/v1/book/:from/:to',
  params: z.object({ from: z.string(), to: z.string() }),
  access: signedIn,
  refusals: { ...WHO, ...INPUT },
  output: bookSchema,
});
/** What their newest transactions were, sold and bought, however long ago. */
export const MOVED_READ = defineProcedure({
  ...base,
  name: 'get_paid.moved.read',
  method: 'GET',
  path: '/v1/moved',
  access: signedIn,
  refusals: WHO,
  output: z.object({ moved: z.array(movedSchema) }),
});
export const MEMBERS_READ = defineProcedure({
  ...base,
  name: 'get_paid.offers.members',
  method: 'GET',
  path: '/v1/offers/:id/members',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...NOT_FOUND },
  output: z.object({ members: z.array(memberSchema) }),
});
/** Members a leader has already, with the day until which each has paid. Each gets a link of their own; the same name again is the same member. */
export const MEMBERS_BRING = defineProcedure({
  ...base,
  name: 'get_paid.offers.bring',
  method: 'POST',
  path: '/v1/offers/:id/members',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER },
  input: z
    .object({
      people: z
        .array(z.object({ name: titleSchema, paidUntil: instantSchema }).strict())
        .min(1)
        .max(MOST_BROUGHT),
    })
    .strict(),
  output: z.object({ members: z.array(memberSchema) }),
  samples: [
    { verdict: 'accept', input: { people: [{ name: '@tom', paidUntil: '2027-01-20T00:00:00.000Z' }] } },
    { verdict: 'refuse', input: { people: [] } },
    { verdict: 'refuse', input: { people: [{ name: '@tom', paidUntil: 'next week' }] } },
  ],
});
/** A new link for somebody who was brought along, when another person came by the old one. That one is out, and is never charged. */
export const MEMBER_INVITE = defineProcedure({
  ...base,
  name: 'get_paid.members.invite',
  method: 'POST',
  path: '/v1/members/:id/invite',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER },
  input: nothing,
  output: z.object({ members: z.array(memberSchema) }),
  samples: nothingSamples,
});
/**
 * Gives money back, all of a payment or a part. What goes back can never be more than came. `left`: how much could still go back when they decided. If it
 * is another sum by now, some of it has gone back meanwhile, perhaps from their other device, and nothing more goes before they have seen that.
 */
export const BACKS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.backs.create',
  method: 'POST',
  path: '/v1/payments/:id/back',
  params: byId,
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...NAMES,
    ...MAKE,
    ...NOT_FOUND,
    ...NETWORK,
    ...OVER,
    ...REAL,
    ...BY_HAND,
    ...FEE,
    'get_paid.more_than_came': 'CONFLICT',
    'get_paid.back_cents': 'BAD_REQUEST',
    'get_paid.not_enough': 'CONFLICT',
  },
  input: z.object({ id: idSchema, amount: amountSchema, left: amountSchema }).strict(),
  output: backToSignSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, amount: '20', left: '50' } },
    { verdict: 'refuse', input: { id: ID, amount: '50' } },
    { verdict: 'refuse', input: { id: ID } },
  ],
});
export const BACK_SIGN = defineProcedure({
  ...base,
  name: 'get_paid.backs.sign',
  method: 'POST',
  path: '/v1/backs/:id/sign',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...SIGN, ...BY_HAND, ...FREEZE, ...WARD, 'get_paid.more_than_came': 'CONFLICT' },
  input: signatures,
  output: backSchema,
  samples: signaturesSamples,
});
/** Takes back a refund that waits for its payment to be final. What was signed is thrown away. Once the payment is final it is too late. */
export const BACK_CANCEL = defineProcedure({
  ...base,
  name: 'get_paid.backs.cancel',
  method: 'POST',
  path: '/v1/backs/:id/cancel',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER },
  input: nothing,
  output: backSchema,
  samples: nothingSamples,
});
/** Every refund of theirs that waits to be sent, the one that ends first first, however many sales came since. */
export const BACKS_WAITING = defineProcedure({
  ...base,
  name: 'get_paid.backs.waiting',
  method: 'GET',
  path: '/v1/backs/waiting',
  access: signedIn,
  refusals: WHO,
  output: z.object({ waiting: z.array(backWaitsSchema) }),
});
/** Right before the seller's wallet sends a refund that it signed: one more look, and what it hands to the token. Null: it is there already. */
export const BACK_SEND = defineProcedure({
  ...base,
  name: 'get_paid.backs.send',
  method: 'POST',
  path: '/v1/backs/:id/send',
  params: byId,
  access: signedIn,
  refusals: {
    ...WHO,
    ...INPUT,
    ...NOT_FOUND,
    ...WARD,
    'get_paid.refund_waits': 'CONFLICT',
    'get_paid.more_than_came': 'CONFLICT',
    ...NETWORK,
    ...OVER,
    ...REAL,
    ...FREEZE,
    ...FEE,
    'get_paid.not_enough': 'CONFLICT',
    'get_paid.wallet_cannot': 'CONFLICT',
  },
  input: nothing,
  output: z.object({ back: backSchema, send: toSendSchema.nullable() }),
  samples: nothingSamples,
});
export const GROUPS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.groups.create',
  method: 'POST',
  path: '/v1/groups',
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...MAKE, ...CHAT },
  input: z.object({ id: idSchema, chat: chatSchema }).strict(),
  output: groupSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, chat: 'telegram' } },
    { verdict: 'refuse', input: { id: ID, chat: 'whatsapp' } },
  ],
});
export const GROUP_READ = defineProcedure({
  ...base,
  name: 'get_paid.groups.read',
  method: 'GET',
  path: '/v1/groups/:id',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...NOT_FOUND },
  output: groupSchema,
});

/** What Discord gives somebody who said yes to us there: a code of its own that works once, and which door of ours it was for. */
const back = z.object({ chat: chatSchema, code: z.string().min(1).max(200), state: z.string().min(1).max(40) }).strict();
const backSamples = [
  { verdict: 'accept', input: { chat: 'discord', code: 'NhhvTDYsFcdgNLnnLijcl7Ku7bEEeee', state: 'abcdefghijkl' } },
  { verdict: 'refuse', input: { chat: 'discord', code: '', state: 'abcdefghijkl' } },
] as const;
const arrive = { ...base, method: 'POST', input: back, output: arrivedSchema, samples: backSamples } as const;
/** A leader comes back from letting our bot into a server. Only whoever asked for this group can give it one. */
export const GROUP_ARRIVE = defineProcedure({
  ...arrive,
  name: 'get_paid.groups.arrive',
  path: '/v1/arrive',
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...CHAT, ...NOT_FOUND, ...OVER },
});
/** A member comes back from the chat, in whichever browser it opened. */
export const OPEN_ARRIVE = defineProcedure({
  ...arrive,
  name: 'get_paid.open.arrive',
  path: '/v1/open/arrive',
  access: open,
  refusals: { ...INPUT, ...CHAT, ...NOT_FOUND, ...OVER },
});

// What a buyer does: signed in, and once more for anybody.

const readPage = { ...base, method: 'GET', params: byCode, output: pageSchema } as const;
/** The page of a link. The one call that needs nothing: a leader puts it on the wall. */
export const PAGE_READ = defineProcedure({
  ...readPage,
  name: 'get_paid.pages.read',
  path: '/v1/open/pages/:code',
  access: open,
  refusals: NOT_FOUND,
});

const invite = z.string().max(40).optional();
/** What the wallet signed (`proveData`), less than ten minutes ago. */
const proof = z.object({ at: z.number().int().positive(), signature: signatureSchema }).strict().optional();
const buySamples = [
  { verdict: 'accept', input: { id: ID } },
  { verdict: 'refuse', input: { id: 1 } },
] as const;
/** Makes a purchase and says what to sign. Nothing leaves before that. The same call again gives the same one. */
export const BUYS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.buys.create',
  method: 'POST',
  path: '/v1/pages/:code/buys',
  params: byCode,
  access: signedIn,
  refusals: { ...WHO, ...NAMES, ...BUY },
  input: z.object({ id: idSchema, invite }).strict(),
  output: purchaseToSignSchema,
  samples: buySamples,
});
export const OPEN_BUYS_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.open.buys.create',
  method: 'POST',
  path: '/v1/open/pages/:code/buys',
  params: byCode,
  access: open,
  /** `prove_wallet`: where the money is real, the wallet shows first that whoever asks has it (`proof`). Nothing was made, and the same call goes on with it. */
  refusals: { ...BUY, 'get_paid.key_missing': 'UNAUTHORIZED', ...SIGNATURE, ...OVER, 'get_paid.prove_wallet': 'PRECONDITION_FAILED' },
  /** `later`: the money comes to this wallet from an exchange once it is signed, so nobody asks for it now. */
  input: z
    .object({ id: idSchema, wallet: addressSchema, name: titleSchema.optional(), invite, later: z.boolean().optional(), proof })
    .strict(),
  output: purchaseToSignSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, wallet: WALLET } },
    { verdict: 'accept', input: { id: ID, wallet: WALLET, later: true } },
    { verdict: 'accept', input: { id: ID, wallet: WALLET, proof: { at: 1_798_700_000, signature: SIGNED } } },
    { verdict: 'refuse', input: { id: ID, wallet: WALLET, proof: { at: 1_798_700_000 } } },
    { verdict: 'refuse', input: { id: ID } },
  ],
});

/**
 * Opens what a wallet bought in another browser. The wallet signs `findData`, so only its owner can, and from then on the purchase belongs to the
 * browser that asked. What was bought with an account of ours opens there.
 */
export const OPEN_BUY_FIND = defineProcedure({
  ...base,
  name: 'get_paid.open.buys.find',
  method: 'POST',
  path: '/v1/open/pages/:code/find',
  params: byCode,
  access: open,
  refusals: { 'get_paid.key_missing': 'UNAUTHORIZED', ...INPUT, ...NOT_FOUND, ...OVER, 'get_paid.signature_wrong': 'BAD_REQUEST' },
  input: z.object({ wallet: addressSchema, at: z.number().int().positive(), signature: signatureSchema }).strict(),
  output: purchaseSchema,
  samples: [
    { verdict: 'accept', input: { wallet: WALLET, at: 1_798_700_000, signature: SIGNED } },
    { verdict: 'refuse', input: { wallet: WALLET, at: 1_798_700_000 } },
  ],
});

/** A new key for a purchase. The old one, and every link with it, opens nothing from then on. Only its hash comes here, as with the first one. */
export const OPEN_BUY_REKEY = defineProcedure({
  ...base,
  name: 'get_paid.open.buys.rekey',
  method: 'POST',
  path: '/v1/open/buys/:id/key',
  params: byId,
  access: open,
  refusals: { 'get_paid.key_missing': 'UNAUTHORIZED', ...INPUT, ...NOT_FOUND },
  input: z.object({ browser: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  output: purchaseSchema,
  samples: [
    { verdict: 'accept', input: { browser: '1f'.repeat(32) } },
    { verdict: 'refuse', input: { browser: 'the key itself' } },
  ],
});

type Part = { readonly name: string; readonly path: string };
const both = <M extends object, O extends object>(part: Part, mine: M, theirs: O) =>
  [
    { ...base, ...mine, name: `get_paid.buys.${part.name}`, path: `/v1/buys/:id${part.path}`, params: byId },
    { ...base, ...theirs, name: `get_paid.open.buys.${part.name}`, path: `/v1/open/buys/:id${part.path}`, params: byId },
  ] as const;
const KEY = { 'get_paid.key_missing': 'UNAUTHORIZED' } as const;

const READ = { method: 'GET', output: purchaseSchema } as const;
const [readMine, readTheirs] = both(
  { name: 'read', path: '' },
  { ...READ, access: signedIn, refusals: { ...WHO, ...NOT_FOUND } },
  { ...READ, access: open, refusals: { ...KEY, ...NOT_FOUND } },
);
export const BUY_READ = defineProcedure(readMine);
export const OPEN_BUY_READ = defineProcedure(readTheirs);

/**
 * One file for both sides: whoever asks, and whenever, gets the same bytes. Only once the payment is final. What went back of a payment with a shared card is
 * the card's owner's to know, and isn't in the file of whoever paid.
 */
const RECEIPT = { method: 'GET', output: z.object({ name: z.string(), pdf: z.string() }) } as const;
const [receiptMine, receiptTheirs] = both(
  { name: 'receipt', path: '/receipt' },
  { ...RECEIPT, access: signedIn, refusals: { ...WHO, ...NOT_FOUND, ...OVER } },
  { ...RECEIPT, access: open, refusals: { ...KEY, ...NOT_FOUND, ...OVER } },
);
export const BUY_RECEIPT = defineProcedure(receiptMine);
export const OPEN_BUY_RECEIPT = defineProcedure(receiptTheirs);
/** The same file for whoever was paid, by the number of the payment. */
export const CAME_RECEIPT = defineProcedure({
  ...base,
  ...RECEIPT,
  name: 'get_paid.came.receipt',
  path: '/v1/came/:id/receipt',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...NOT_FOUND, ...OVER },
});

const SIGNING = { method: 'POST', input: yes, output: purchaseSchema, samples: signaturesSamples } as const;
const [signMine, signTheirs] = both(
  { name: 'sign', path: '/sign' },
  { ...SIGNING, access: signedIn, refusals: { ...WHO, ...SIGN, ...FREEZE, ...HELD, ...WARD } },
  { ...SIGNING, access: open, refusals: { ...KEY, ...SIGN, ...FREEZE, ...HELD, ...WARD, ...ACCOUNT } },
);
export const BUY_SIGN = defineProcedure(signMine);
export const OPEN_BUY_SIGN = defineProcedure(signTheirs);

/**
 * What is still to sign: a purchase that nobody has signed, a lower price for the months that are signed, or the next months. A lower price has the same
 * number as the one before it, so only one of the two can ever be paid.
 */
const WORDS = { method: 'POST', input: nothing, output: purchaseToSignSchema, samples: nothingSamples } as const;
const [wordsMine, wordsTheirs] = both(
  { name: 'words', path: '/words' },
  { ...WORDS, access: signedIn, refusals: { ...WHO, ...SIGN } },
  { ...WORDS, access: open, refusals: { ...KEY, ...SIGN } },
);
export const BUY_WORDS = defineProcedure(wordsMine);
export const OPEN_BUY_WORDS = defineProcedure(wordsTheirs);

/** From the first call on we send nothing more of it. What is signed with the answer makes sure that nobody else can either. */
const STOPPING = { method: 'POST', input: nothing, output: wordsSchema, samples: nothingSamples } as const;
const [stopMine, stopTheirs] = both(
  { name: 'stop', path: '/stop' },
  { ...STOPPING, access: signedIn, refusals: { ...WHO, ...STOP } },
  { ...STOPPING, access: open, refusals: { ...KEY, ...STOP } },
);
export const BUY_STOP = defineProcedure(stopMine);
export const OPEN_BUY_STOP = defineProcedure(stopTheirs);

const STOPPED = { method: 'POST', input: signatures, output: purchaseSchema, samples: signaturesSamples } as const;
const [stoppedMine, stoppedTheirs] = both(
  { name: 'stopped', path: '/stop/sign' },
  { ...STOPPED, access: signedIn, refusals: { ...WHO, ...STOP } },
  { ...STOPPED, access: open, refusals: { ...KEY, ...STOP } },
);
export const BUY_STOP_SIGN = defineProcedure(stoppedMine);
export const OPEN_BUY_STOP_SIGN = defineProcedure(stoppedTheirs);

/** They left the group and want to stay a member after all: payments go on once they are back in. */
/** Nobody sees it any more, and what was read for it is deleted. */
export const TRADING_HIDE = defineProcedure({
  ...base,
  name: 'get_paid.trading.hide',
  method: 'POST',
  path: '/v1/trading/hide',
  access: signedIn,
  refusals: { ...WHO, ...INPUT, 'get_paid.trading_unset': 'PRECONDITION_FAILED' },
  input: nothing,
  output: myTradingSchema,
  samples: nothingSamples,
});

const STAYING = { method: 'POST', input: nothing, output: purchaseSchema, samples: nothingSamples } as const;
const [stayMine, stayTheirs] = both(
  { name: 'stay', path: '/stay' },
  { ...STAYING, access: signedIn, refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER } },
  { ...STAYING, access: open, refusals: { ...KEY, ...INPUT, ...NOT_FOUND, ...OVER } },
);
export const BUY_STAY = defineProcedure(stayMine);
export const OPEN_BUY_STAY = defineProcedure(stayTheirs);
/** A door that nobody has opened yet, for whoever opened the last one with the wrong account. The old one opens nothing any more. */
const [doorMine, doorTheirs] = both(
  { name: 'door', path: '/door' },
  { ...STAYING, access: signedIn, refusals: { ...WHO, ...INPUT, ...NOT_FOUND, ...OVER } },
  { ...STAYING, access: open, refusals: { ...KEY, ...INPUT, ...NOT_FOUND, ...OVER } },
);
export const BUY_DOOR = defineProcedure(doorMine);
export const OPEN_BUY_DOOR = defineProcedure(doorTheirs);

/** What is left at the address of a purchase goes to another one, all of it or less. The wallet that the page made signs it. */
export const OPEN_REST_CREATE = defineProcedure({
  ...base,
  name: 'get_paid.open.rests.create',
  method: 'POST',
  path: '/v1/open/buys/:id/rest',
  params: byId,
  access: open,
  refusals: {
    ...KEY,
    ...INPUT,
    ...NOT_FOUND,
    ...NETWORK,
    ...MAKE,
    ...OVER,
    /** Something of it has moved, or is signed for a payment. */
    'get_paid.not_enough': 'CONFLICT',
    /** Nobody gets it there. */
    'get_paid.address_wrong': 'BAD_REQUEST',
  },
  input: z.object({ id: idSchema, to: addressSchema, amount: amountSchema }).strict(),
  output: wordsSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, to: WALLET, amount: '8.5' } },
    { verdict: 'refuse', input: { id: ID, to: 'my exchange', amount: '8.5' } },
  ],
});
/** `:id` is the purchase, and each signature says which transfer it is for. */
export const OPEN_REST_SIGN = defineProcedure({
  ...base,
  name: 'get_paid.open.rests.sign',
  method: 'POST',
  path: '/v1/open/buys/:id/rest/sign',
  params: byId,
  access: open,
  refusals: { ...KEY, ...INPUT, ...NOT_FOUND, ...NETWORK, ...SIGNATURE, ...OVER, 'get_paid.not_enough': 'CONFLICT' },
  input: signatures,
  output: purchaseSchema,
  samples: signaturesSamples,
});

// What the service that keeps the cards says about a sale. No front door leads here.

const cards = { ...base, method: 'POST', access: { caller: 'service', callers: ['svc-bank'] }, output: cardSaleSchema } as const;
const CARDS = { ...INPUT, ...NOT_FOUND, 'get_paid.service_only': 'UNAUTHORIZED' } as const;
const REF = 'card:7d2c1f50';
/** Keeps a sale for one card payment. The same `ref` again has the same answer, and says how it stands. */
export const CARD_HOLD = defineProcedure({
  ...cards,
  name: 'get_paid.cards.hold',
  path: '/s2s/v1/sales/hold',
  refusals: {
    ...CARDS,
    'get_paid.shut': 'CONFLICT',
    'get_paid.yourself': 'BAD_REQUEST',
    /** It costs something else. Nothing is held. */
    'get_paid.other_amount': 'CONFLICT',
    'get_paid.id_used': 'CONFLICT',
  },
  /** `buyer`: the account whose card it is. */
  input: z.object({ code: codeSchema, ref: refSchema, buyer: idSchema, amount: centsSchema }).strict(),
  samples: [
    { verdict: 'accept', input: { code: 'Qm9vay1vbmU_-x1y', ref: REF, buyer: ID, amount: '4.50' } },
    { verdict: 'refuse', input: { code: 'Qm9vay1vbmU_-x1y', ref: REF, buyer: ID, amount: '4.505' } },
  ],
});
/** Says how it ended, once and for good. After `declined` the sale is free for whoever pays next. */
export const CARD_SETTLE = defineProcedure({
  ...cards,
  name: 'get_paid.cards.settle',
  path: '/s2s/v1/sales/settle',
  /** `over`: it ended the other way already. */
  refusals: { ...CARDS, ...OVER },
  input: z.object({ ref: refSchema, outcome: z.enum(['paid', 'declined']) }).strict(),
  samples: [
    { verdict: 'accept', input: { ref: REF, outcome: 'paid' } },
    { verdict: 'refuse', input: { ref: REF, outcome: 'maybe' } },
  ],
});
/** Money that has gone back to the card. The same `id` again counts once. */
export const CARD_BACK = defineProcedure({
  ...cards,
  name: 'get_paid.cards.back',
  path: '/s2s/v1/sales/back',
  /** `over`: it was never paid. */
  refusals: {
    ...CARDS,
    ...OVER,
    'get_paid.id_used': 'CONFLICT',
    'get_paid.more_than_came': 'CONFLICT',
    'get_paid.amount_zero': 'BAD_REQUEST',
  },
  input: z.object({ ref: refSchema, id: refSchema, amount: centsSchema }).strict(),
  samples: [
    { verdict: 'accept', input: { ref: REF, id: 'back:1', amount: '4.5' } },
    { verdict: 'refuse', input: { ref: REF, id: 'back:1', amount: 4.5 } },
  ],
});

// Sales of a shop whose cashiers, drawer and days `svc-bank` keeps. It says whose till it is, and no front door leads here either.

const counter = { ...base, method: 'POST', access: { caller: 'service', callers: ['svc-bank'] } } as const;
/** The same `id` again is the same sale with the same code. */
export const COUNTER_SELL = defineProcedure({
  ...counter,
  name: 'get_paid.counter.sell',
  path: '/s2s/v1/counter/sell',
  refusals: {
    ...CARDS,
    'get_paid.amount_zero': 'BAD_REQUEST',
    'get_paid.id_used': 'CONFLICT',
    'get_paid.no_wallet': 'PRECONDITION_FAILED',
    'get_paid.account_unseen': 'SERVICE_UNAVAILABLE',
    'get_paid.name_ours': 'BAD_REQUEST',
  },
  input: z
    .object({ owner: idSchema, id: idSchema, title: titleSchema, amount: centsSchema, shop: z.string().trim().min(1).max(64) })
    .strict(),
  output: counterSaleSchema,
  samples: [
    { verdict: 'accept', input: { owner: ID, id: ID, title: 'Flat white', amount: '4.50', shop: 'Corner Café' } },
    { verdict: 'refuse', input: { owner: ID, id: ID, title: 'Flat white', amount: '4.505', shop: 'Corner Café' } },
  ],
});
/** Calls it off. If somebody was quicker, it says so and stays. */
export const COUNTER_END = defineProcedure({
  ...counter,
  name: 'get_paid.counter.end',
  path: '/s2s/v1/counter/end',
  refusals: CARDS,
  input: z.object({ owner: idSchema, id: idSchema }).strict(),
  output: counterSaleSchema,
  samples: [
    { verdict: 'accept', input: { owner: ID, id: ID } },
    { verdict: 'refuse', input: { owner: ID } },
  ],
});
/** What isn't this seller's is left out. `backSince`: every other sale of theirs too, of which something has gone back since then or is about to. */
export const COUNTER_READ = defineProcedure({
  ...counter,
  name: 'get_paid.counter.read',
  path: '/s2s/v1/counter/read',
  refusals: CARDS,
  input: z.object({ owner: idSchema, ids: z.array(idSchema).max(200), backSince: instantSchema.optional() }).strict(),
  output: z.object({ sales: z.array(counterSaleSchema) }),
  samples: [
    { verdict: 'accept', input: { owner: ID, ids: [ID] } },
    { verdict: 'refuse', input: { owner: ID, ids: ['x'] } },
  ],
});

/** Right before a wallet sends what it signed: one more look at whether it is still to be paid, and what it hands to the token. Null: it is there. */
export const OPEN_BUY_SEND = defineProcedure({
  ...base,
  name: 'get_paid.open.buys.send',
  method: 'POST',
  path: '/v1/open/buys/:id/send',
  params: byId,
  access: open,
  refusals: {
    ...KEY,
    ...INPUT,
    ...NOT_FOUND,
    ...NETWORK,
    ...OVER,
    ...REAL,
    'get_paid.stopped': 'SERVICE_UNAVAILABLE',
    'get_paid.not_enough': 'CONFLICT',
    /** The token refuses it from this wallet, and it would only cost the fee. */
    'get_paid.wallet_cannot': 'CONFLICT',
  },
  input: nothing,
  output: z.object({ purchase: purchaseSchema, send: toSendSchema.nullable() }),
  samples: nothingSamples,
});

// Only on a practice network, where nothing is worth anything.

const PRACTICE = { 'get_paid.practice_only': 'NOT_FOUND' } as const;
/** Practice dollars for a wallet that a page made. */
export const PRACTICE_DOLLARS = defineProcedure({
  ...base,
  name: 'get_paid.practice.dollars',
  method: 'POST',
  path: '/v1/open/practice/dollars',
  access: open,
  refusals: { ...INPUT, ...PRACTICE, ...NETWORK, 'get_paid.too_many': 'TOO_MANY_REQUESTS' },
  /** `amount`: up to so much. Without it: enough to look around. */
  input: z.object({ wallet: addressSchema, amount: amountSchema.optional() }).strict(),
  output: z.object({ has: amountSchema }),
  samples: [
    { verdict: 'accept', input: { wallet: WALLET } },
    { verdict: 'refuse', input: {} },
  ],
});
/** What a wallet that a page made asks the practice network, as any wallet asks its own. It takes nothing but payments of these dollars. */
export const PRACTICE_NETWORK = defineProcedure({
  ...base,
  name: 'get_paid.practice.network',
  method: 'POST',
  path: '/v1/open/practice/network',
  access: open,
  refusals: { ...INPUT, ...PRACTICE, ...NETWORK, 'get_paid.too_many': 'TOO_MANY_REQUESTS' },
  input: z
    .object({
      method: z.enum([
        'eth_blockNumber',
        'eth_call',
        'eth_chainId',
        'eth_estimateGas',
        'eth_gasPrice',
        'eth_getBalance',
        'eth_getBlockByNumber',
        'eth_getCode',
        'eth_getTransactionCount',
        'eth_getTransactionReceipt',
        'eth_maxPriorityFeePerGas',
        'eth_sendRawTransaction',
      ]),
      /** As JSON, like the answer: each question has another shape. */
      params: z.string().max(8_000).default('[]'),
    })
    .strict(),
  output: z.object({ result: z.string() }),
  samples: [
    { verdict: 'accept', input: { method: 'eth_chainId' } },
    { verdict: 'refuse', input: { method: 'anvil_setBalance', params: '["0x1"]' } },
  ],
});
/** Made-up people who buy this offer: one pays, one runs short, one leaves. Their wallets and accounts are practice's own. */
export const PRACTICE_PEOPLE = defineProcedure({
  ...base,
  name: 'get_paid.practice.people',
  method: 'POST',
  path: '/v1/offers/:id/practice',
  params: byId,
  access: signedIn,
  refusals: { ...WHO, ...INPUT, ...PRACTICE, ...NOT_FOUND, ...CHAT, 'get_paid.too_many': 'TOO_MANY_REQUESTS' },
  input: nothing,
  output: z.object({ coming: z.number().int() }),
  samples: nothingSamples,
});
/** The practice chat, as the person whose purchase or group this is sees it. */
export const practiceChatSchema = z.object({
  chat: chatSchema,
  title: z.string(),
  people: z.array(z.object({ name: z.string(), is: z.enum(['owner', 'doorman', 'member', 'asking', 'out']), me: z.boolean() })),
  said: z.array(z.object({ from: z.string(), words: z.string() })),
  faults: z.object({ slow: z.boolean(), wait: z.boolean(), lost: z.boolean(), noRights: z.boolean() }),
  /** The chat sends whoever opened the door back to a page of ours with this, as Discord does. */
  back: back.nullable(),
});
export type PracticeChat = z.infer<typeof practiceChatSchema>;
/** Opens a door of the practice chat, as an app on a phone would: whoever has the link is whoever they are there. */
export const PRACTICE_CHAT = defineProcedure({
  ...base,
  name: 'get_paid.practice.chat',
  method: 'POST',
  path: '/v1/open/practice/chat',
  access: open,
  refusals: { ...INPUT, ...PRACTICE, ...CHAT, ...NOT_FOUND },
  input: z
    .object({
      /** The door that the group or the purchase gave. */
      door: z.string().max(800),
      /** Which practice account. The browser makes it, so two people are never the same one. */
      account: buyerAccount(),
      do: z.enum(['look', 'open', 'open_channel', 'join', 'leave', 'remove_doorman', 'let_doorman_back', 'slow', 'wait', 'lost', 'well']),
    })
    .strict(),
  output: practiceChatSchema,
  samples: [
    { verdict: 'accept', input: { door: 'https://t.me/x?start=abc', account: 'a'.repeat(43), do: 'open' } },
    { verdict: 'refuse', input: { door: 'https://t.me/x?start=abc', account: 'a', do: 'open' } },
  ],
});
function buyerAccount() {
  return z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'not an account');
}

/** Reserves the till's one sale for a wallet card. A repeat reads the same reservation. `card`: one of those beside the everyday one. */
export const WALLET_CARD_BUY = defineProcedure({
  ...base,
  name: 'get_paid.cards.buy',
  method: 'POST',
  path: '/v1/sales/:code/wallet-card',
  params: byCode,
  access: signedIn,
  refusals: { ...WHO, ...NAMES, ...BUY, ...FREEZE, ...OVER },
  input: z
    .object({
      amount: amountSchema,
      partner: addressSchema,
      version: z.string().regex(/^[1-9]\d{0,18}$/),
      card: z
        .string()
        .regex(/^0x[0-9a-f]{64}$/)
        .optional(),
      /** With a card that somebody shared with them, and more than it pays by itself: the sale is held for five minutes while its owner is asked. */
      ask: z.literal(true).optional(),
    })
    .strict(),
  output: walletCardSaleSchema,
  samples: [
    { verdict: 'accept', input: { amount: '1.23', partner: WALLET, version: '1' } },
    { verdict: 'accept', input: { amount: '1.23', partner: WALLET, version: '1', card: `0x${'1a'.repeat(32)}` } },
    { verdict: 'refuse', input: { amount: '1.23', partner: WALLET, version: '0' } },
    { verdict: 'refuse', input: { amount: '1.23', partner: WALLET, version: '1', card: 'mine' } },
  ],
});
