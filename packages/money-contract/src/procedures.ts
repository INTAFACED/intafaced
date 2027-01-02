import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import {
  carrySchema,
  dayLeftSchema,
  elsewhereSchema,
  forSchema,
  cameBackSchema,
  cardAsksSchema,
  givesBackSchema,
  keySchema,
  leavesSchema,
  nonceSchema,
  openSchema,
  payAmountSchema,
  promiseSchema,
  purseSchema,
  receiptsSchema,
  sumSchema,
  takeSchema,
  userSchema,
  walletSchema,
  wardSchema,
  type Room,
} from './schemas.js';

/** Who may ask, and for which part of the app it speaks. Nobody says it in the call: the signature of the calling service decides it. */
export const ROOM_OF = {
  'svc-personal-pay': 'people-pay',
  'svc-get-paid': 'get-paid',
  'svc-savings': 'save',
  'svc-payout-desk': 'payouts',
} as const satisfies Partial<Record<ServiceName, Room>>;
const callers: (keyof typeof ROOM_OF)[] = ['svc-personal-pay', 'svc-get-paid', 'svc-savings', 'svc-payout-desk'];

const base = { service: 'svc-money', transport: 'http', method: 'POST', access: { caller: 'service', callers } } as const;
const CALL = { 'money.input_invalid': 'BAD_REQUEST', 'money.service_only': 'UNAUTHORIZED' } as const;
/** Nobody can say right now. Nothing was taken by this call, and the same call asks again. */
const UNSEEN = { 'money.unseen': 'SERVICE_UNAVAILABLE' } as const;
const NOT_FOUND = { 'money.not_found': 'NOT_FOUND' } as const;
/** The wallet is somebody else's here. */
const OWNER = { 'money.other_owner': 'FORBIDDEN' } as const;
const OTHER = {
  /** The same key with other terms. */
  'money.key_used': 'CONFLICT',
  /** This wallet's payment number stands for something else. */
  'money.number_used': 'CONFLICT',
} as const;

const NINA = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const WALLET = `0x${'1a'.repeat(20)}`;
const sample = {
  key: 'payment:7d2c1f50-0a3e-4c0a-9a55-1f5b0e8f7a02',
  amount: '4.5',
  to: `0x${'2b'.repeat(20)}`,
  toUser: null,
  nonce: `0x${'3c'.repeat(32)}`,
  validFrom: null,
  diesAt: '2027-01-01T00:00:00Z',
  what: { kind: 'person', title: 'Pizza', payee: 'sam' },
  refunds: null,
};
const gives = {
  userId: NINA,
  wallet: WALLET,
  nonce: sample.nonce,
  to: sample.to,
  amount: '4.5',
  diesAt: sample.diesAt,
  came: { from: sample.to, nonce: `0x${'4d'.repeat(32)}` },
};
const signed = { ...sample, userId: NINA, wallet: WALLET, signedAt: '2026-12-30T10:00:00.123Z' };

/**
 * Asked for a signature that is stored and not sent yet. All of these or none. The same call again gives the same promises. Whoever gets no answer knows
 * nothing and asks again with the same keys. Without a yes from here nothing may be sent. A no by name is for good: the same keys get it again, also when
 * the first question arrives after the second one, so whoever hears it can throw the signature away. Another try takes other keys.
 */
export const MONEY_TAKE = defineProcedure({
  ...base,
  name: 'money.takes.create',
  path: '/s2s/v1/takes',
  refusals: {
    ...CALL,
    ...UNSEEN,
    ...OTHER,
    'money.not_enough': 'CONFLICT',
    /** Its time is over, or the token took its number for nothing. It is never taken again. */
    'money.over': 'CONFLICT',
    /** What it gives back isn't known here, was paid to somebody else, or this would go to somebody who didn't pay it. */
    'money.refund_unknown': 'CONFLICT',
    /** It has arrived, and the network could still take it back. */
    'money.refund_early': 'CONFLICT',
    'money.refund_too_much': 'CONFLICT',
    /** The payer turned payments off, or wants no more than so much to leave in a day. */
    'money.off': 'CONFLICT',
    'money.frozen': 'CONFLICT',
    'money.over_day': 'CONFLICT',
    /** Savings go only into the one contract that brings them back. */
    'money.not_there': 'CONFLICT',
    ...OWNER,
    /** Something that was signed for this wallet contradicts what stands here. */
    'money.wallet_held': 'CONFLICT',
  },
  input: takeSchema,
  checks: {
    ends_after_it_begins: { at: 'input.takes[]', says: 'it ends before it begins' },
    no_payment_twice: { at: 'input', says: 'the same payment twice' },
  },
  output: z.object({ promises: z.array(promiseSchema) }),
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, takes: [sample] } },
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, takes: [{ ...sample, validFrom: '2026-12-31T00:00:00Z' }] } },
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, takes: [{ ...sample, signedAt: '2026-12-30T10:00:00.123Z' }] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, takes: [{ ...sample, amount: 4.5 }] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, takes: [{ ...sample, amount: '0.00' }] } },
    {
      verdict: 'refuse',
      by: 'ends_after_it_begins',
      input: { userId: NINA, wallet: WALLET, takes: [{ ...sample, validFrom: sample.diesAt }] },
    },
    { verdict: 'refuse', by: 'no_payment_twice', input: { userId: NINA, wallet: WALLET, takes: [sample, sample] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, takes: [] } },
  ],
});
export const MONEY_CARRY = defineProcedure({
  ...base,
  name: 'money.takes.carry',
  path: '/s2s/v1/takes/carry',
  refusals: CALL,
  input: carrySchema,
  checks: {
    ends_after_it_begins: { at: 'input.rows[]', says: 'it ends before it begins' },
    no_payment_twice: { at: 'input', says: 'the same payment twice' },
  },
  /** `held`: these contradict what stood here. They are written down, and nothing new leaves their wallet until neither of the two can go any more. */
  output: z.object({
    kept: z.number().int(),
    held: z.array(z.object({ key: keySchema, why: z.enum(['other_owner', 'other_terms', 'number_used']) })),
  }),
  samples: [
    { verdict: 'accept', input: { rows: [], last: true } },
    { verdict: 'accept', input: { rows: [signed], last: false } },
    { verdict: 'refuse', input: { rows: [sample], last: false } },
    { verdict: 'refuse', by: 'ends_after_it_begins', input: { rows: [{ ...signed, validFrom: sample.diesAt }], last: false } },
    { verdict: 'refuse', by: 'no_payment_twice', input: { rows: [signed, signed], last: false } },
  ],
});
/** What has become of a promise. This is the truth: an event only says that it is time to look. */
export const MONEY_PROMISE_READ = defineProcedure({
  ...base,
  name: 'money.promises.read',
  path: '/s2s/v1/promises/read',
  refusals: { ...CALL, ...NOT_FOUND },
  input: z.object({ userId: userSchema, wallet: walletSchema, key: keySchema }).strict(),
  output: promiseSchema,
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, key: sample.key } },
    { verdict: 'refuse', input: { key: sample.key } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, key: 'Pizza for sam' } },
  ],
});
/** A savings run that nobody had yet. The answer says what became of it: a number that is taken already stays as it is. */
export const MONEY_LET_GO = defineProcedure({
  ...base,
  name: 'money.promises.let_go',
  path: '/s2s/v1/promises/let-go',
  refusals: { ...CALL, ...NOT_FOUND },
  input: z.object({ userId: userSchema, wallet: walletSchema, key: keySchema }).strict(),
  output: promiseSchema,
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, key: sample.key } },
    { verdict: 'refuse', input: { key: sample.key } },
  ],
});
/** Said by a shop before the wallet signs that money goes back, and proven by what the network shows of the payment that brought it. */
export const MONEY_GIVES_BACK = defineProcedure({
  ...base,
  access: { caller: 'service', callers: ['svc-get-paid'] },
  name: 'money.refunds.announce',
  path: '/s2s/v1/refunds',
  refusals: {
    ...CALL,
    ...UNSEEN,
    /** Nothing came with that number, or to another wallet, or this wouldn't go to who paid it, or this number was announced for something else. */
    'money.refund_unknown': 'CONFLICT',
    'money.refund_too_much': 'CONFLICT',
  },
  input: givesBackSchema,
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: gives },
    { verdict: 'refuse', input: { ...gives, came: undefined } },
    { verdict: 'refuse', input: { ...gives, amount: '0' } },
  ],
});
/** Said once the network shows it, and read there again. From then on it is in the receipt, and for good it counts for no limit any more. */
export const MONEY_CAME_BACK = defineProcedure({
  ...base,
  access: { caller: 'service', callers: ['svc-personal-pay'] },
  name: 'money.refunds.came_back',
  path: '/s2s/v1/refunds/came-back',
  refusals: { ...CALL, ...UNSEEN, ...NOT_FOUND },
  input: cameBackSchema,
  /** `sure`: nothing can take any of it back. Until then it is said again. */
  output: z.object({ sure: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, key: sample.key, transactions: [sample.nonce] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, key: sample.key, transactions: [] } },
  ],
});
/** A question to whoever owns a shared card. They hear of it once, and nothing here decides anything about that payment. */
export const MONEY_CARD_ASKS = defineProcedure({
  ...base,
  access: { caller: 'service', callers: ['svc-personal-pay'] },
  name: 'money.notices.card_asks',
  path: '/s2s/v1/notices/card-asks',
  refusals: CALL,
  input: cardAsksSchema,
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { userId: NINA, key: sample.key, amount: '50' } },
    { verdict: 'refuse', input: { userId: NINA, key: sample.key, amount: 50 } },
  ],
});
/** Of this wallet for its owner, and for nobody else. */
export const MONEY_PURSE = defineProcedure({
  ...base,
  name: 'money.purse.read',
  path: '/s2s/v1/purse',
  refusals: { ...CALL, ...OWNER },
  /** `numbers`: of payments that this wallet may be about to make. */
  input: z.object({ userId: userSchema, wallet: walletSchema, numbers: z.array(nonceSchema).max(100).optional() }).strict(),
  output: purseSchema,
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET } },
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET, numbers: [`0x${'1f'.repeat(32)}`] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET, numbers: ['1'] } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET.toUpperCase() } },
  ],
});

const bank = { ...base, access: { caller: 'service', callers: ['svc-bank'] } } as const;
const left = { key: 'card:hold:7d2c1f50', asset: 'USDC', amount: '4.5', userId: NINA } as const;
const asked = { counts: 'day', happened: false } as const;
const DAY_SAMPLES = [
  { verdict: 'refuse', input: { ...left, asset: 'EUR' } },
  { verdict: 'refuse', input: { ...left, amount: '0' } },
] as const;
/**
 * One limit for everything that leaves somebody, so one place counts it. Asked before money leaves Spending, by the key of the move there: the same key
 * again counts once and has the same answer. Whoever gets no answer and knows of a limit lets nothing leave. `bill`: money that is set aside for one
 * counts for itself. `happened`: it left while nobody answered here, so it is counted and not judged.
 */
export const MONEY_DAY_TAKE = defineProcedure({
  ...bank,
  name: 'money.day.take',
  path: '/s2s/v1/day/take',
  refusals: {
    ...CALL,
    ...NOT_FOUND,
    /** It couldn't be counted in time. The same key asks again. */
    ...UNSEEN,
    'money.key_used': 'CONFLICT',
    /** All of it came back under this key. Another try takes another one. */
    'money.over': 'CONFLICT',
  },
  // A completed move may need its original retry key. Looking for it never reserves anything.
  input: elsewhereSchema.extend({ counts: z.enum(['day', 'bill']), happened: z.boolean(), lookup: z.literal(true).optional() }).strict(),
  /** Not `ok`: nothing was counted, and nothing may leave. `left`: how much of the day there is after this. `again`: from when on it fits. */
  output: z.object({ ok: z.boolean(), limited: z.boolean(), left: sumSchema.nullable(), again: z.string().datetime().nullable() }),
  samples: [
    { verdict: 'accept', input: { ...left, ...asked } },
    { verdict: 'refuse', input: left },
    ...DAY_SAMPLES.map(({ verdict, input }) => ({ verdict, input: { ...input, ...asked } })),
  ],
});
/** `amount`: all that has come back of it so far. Said again, late, or before the question itself, it counts once. A key that is given back whole is over. */
export const MONEY_DAY_BACK = defineProcedure({
  ...bank,
  name: 'money.day.back',
  path: '/s2s/v1/day/back',
  refusals: { ...CALL, 'money.key_used': 'CONFLICT' },
  input: elsewhereSchema,
  output: z.object({ ok: z.literal(true) }),
  samples: [{ verdict: 'accept', input: left }, ...DAY_SAMPLES],
});

/** What is left before anybody asks to move money: for words on a page. It counts and holds nothing, so only the question itself decides. */
export const MONEY_DAY_READ = defineProcedure({
  ...bank,
  name: 'money.day.read',
  path: '/s2s/v1/day/read',
  refusals: CALL,
  input: elsewhereSchema.pick({ userId: true, asset: true }).strict(),
  output: z.object({ day: dayLeftSchema, bill: dayLeftSchema }),
  samples: [
    { verdict: 'accept', input: { userId: NINA, asset: 'USDC' } },
    { verdict: 'refuse', input: { userId: NINA, asset: 'EUR' } },
    { verdict: 'refuse', input: { userId: NINA } },
  ],
});

const coin = { chainId: 84532, token: `0x${'d0'.repeat(20)}` };
const send = { from: 'wallet', coin, wallet: WALLET, nonce: 7, to: sample.to, amount: '4.5' } as const;
const handedIn = { ...send, from: 'signature', nonce: sample.nonce, validFrom: null, diesAt: sample.diesAt } as const;
const { coin: _, ...paidOut } = { ...handedIn, from: 'trading', nonce: 1798761600000000 } as const;
/**
 * Asked right before a wallet that we made signs something that pays somebody. `send` null: it lets somebody fetch money who counts it themselves, or a coin
 * that nobody counts. From a `signature` its number is the token's, and a promise that is taken for that number later speaks for it, so it counts once. With
 * `staysTheirs` it goes into their own protected account and counts for no limit, and only "off" stops it. `nonce`: the number of the transaction. Under one number only one can ever go, so the highest that was asked for under it
 * counts, once, and none of it any more when the network shows that the number went on something else. `amount` null: it isn't dollars, so only "off" stops it.
 */
export const MONEY_LEAVES = defineProcedure({
  ...base,
  access: { caller: 'service', callers: ['svc-protocol'] },
  name: 'money.leaves.ask',
  path: '/s2s/v1/leaves',
  refusals: { ...CALL, ...UNSEEN },
  input: leavesSchema,
  /** `no` null: it may be signed. `left`: how much of the day there is after this. `again`: from when on it fits. */
  output: z.object({ no: z.enum(['off', 'over_day']).nullable(), left: sumSchema.nullable(), again: z.string().datetime().nullable() }),
  samples: [
    { verdict: 'accept', input: { userId: NINA, send } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, try: 'a1' } } },
    { verdict: 'accept', input: { userId: NINA, send: { ...send, coin: null, amount: null } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, amount: null } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, coin: null } } },
    { verdict: 'accept', input: { userId: NINA, send: paidOut } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...paidOut, diesAt: undefined } } },
    { verdict: 'accept', input: { userId: NINA, send: null } },
    { verdict: 'accept', input: { userId: NINA, send: handedIn } },
    { verdict: 'accept', input: { userId: NINA, send: { ...handedIn, staysTheirs: true } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...handedIn, staysTheirs: false } } },
    { verdict: 'accept', input: { userId: NINA, send: { ...handedIn, yes: true } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...handedIn, yes: false } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, staysTheirs: true } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...handedIn, nonce: 7 } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...handedIn, amount: null } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...handedIn, validFrom: handedIn.diesAt } } },
    { verdict: 'refuse', input: { userId: NINA } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, nonce: -1 } } },
    { verdict: 'refuse', input: { userId: NINA, send: { ...send, amount: '0' } } },
  ],
});

/** Behind the front door's `/api/money`: each is one signed-in person's own. */
const mine = { service: 'svc-money', transport: 'http', access: { caller: 'signedIn' } } as const;
const WHO = { 'money.sign_in': 'UNAUTHORIZED' } as const;

/** What they paid out of their wallet, the newest first. `?before=` takes `next` of the page before. */
export const MONEY_RECEIPTS = defineProcedure({
  ...mine,
  name: 'money.receipts.list',
  method: 'GET',
  path: '/v1/receipts',
  refusals: { ...WHO, 'money.input_invalid': 'BAD_REQUEST' },
  output: receiptsSchema,
});
/** `?transaction=` is one that any other list of theirs shows. */
export const MONEY_FOR = defineProcedure({
  ...mine,
  name: 'money.receipts.for',
  method: 'GET',
  path: '/v1/for',
  refusals: { ...WHO, 'money.input_invalid': 'BAD_REQUEST' },
  output: forSchema,
});
/** What can still leave their wallet, and what they have said about that. */
export const MONEY_OPEN = defineProcedure({
  ...mine,
  name: 'money.open.read',
  method: 'GET',
  path: '/v1/open',
  refusals: WHO,
  output: openSchema,
});
/** From the answer on nothing new is agreed to. What was signed before can still go, and the answer names every one of it. */
export const MONEY_OFF = defineProcedure({
  ...mine,
  name: 'money.ward.off',
  method: 'POST',
  path: '/v1/off',
  refusals: { ...WHO, 'money.input_invalid': 'BAD_REQUEST' },
  output: openSchema,
});
export const MONEY_ON = defineProcedure({
  ...mine,
  name: 'money.ward.on',
  method: 'POST',
  path: '/v1/on',
  refusals: { ...WHO, 'money.input_invalid': 'BAD_REQUEST' },
  output: wardSchema,
});
/**
 * A lower limit holds at once. A higher one, or none, a day later: whoever has the phone for an hour can't lift it. The owner is told of it everywhere they
 * are told of anything, a freeze ends it, and nobody asks for more while their account is frozen.
 */
export const MONEY_DAY = defineProcedure({
  ...mine,
  name: 'money.ward.day',
  method: 'POST',
  path: '/v1/day',
  refusals: { ...WHO, ...UNSEEN, 'money.input_invalid': 'BAD_REQUEST', 'money.frozen': 'CONFLICT' },
  input: z.object({ day: payAmountSchema.nullable() }).strict(),
  output: wardSchema,
  samples: [
    { verdict: 'accept', input: { day: '250' } },
    { verdict: 'accept', input: { day: null } },
    { verdict: 'refuse', input: { day: '0' } },
    { verdict: 'refuse', input: {} },
  ],
});
