import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { carrySchema, keySchema, promiseSchema, purseSchema, takeSchema, userSchema, walletSchema, type Room } from './schemas.js';

/** Who may ask, and for which part of the app it speaks. Nobody says it in the call: the signature of the calling service decides it. */
export const ROOM_OF = { 'svc-personal-pay': 'people-pay', 'svc-get-paid': 'get-paid', 'svc-savings': 'save' } as const satisfies Partial<
  Record<ServiceName, Room>
>;
const callers: (keyof typeof ROOM_OF)[] = ['svc-personal-pay', 'svc-get-paid', 'svc-savings'];

const base = { service: 'svc-money', transport: 'http', method: 'POST', access: { caller: 'service', callers } } as const;
const CALL = { 'money.input_invalid': 'BAD_REQUEST', 'money.service_only': 'UNAUTHORIZED' } as const;
/** Nobody can say right now. Nothing was taken by this call, and the same call asks again. */
const UNSEEN = { 'money.unseen': 'SERVICE_UNAVAILABLE' } as const;
const NOT_FOUND = { 'money.not_found': 'NOT_FOUND' } as const;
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
const signed = { ...sample, userId: NINA, wallet: WALLET, signedAt: '2026-12-30T10:00:00.123Z' };

/**
 * Asked before a signature is stored or sent. All of these or none. The same call again gives the same promises. Whoever gets no answer knows nothing
 * and asks again with the same keys. Without a yes from here nothing may be sent.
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
    /** Its time is over, or it was let go. It is never taken again. */
    'money.over': 'CONFLICT',
    /** What it gives back isn't known here, hasn't arrived, or was paid to somebody else. */
    'money.refund_unknown': 'CONFLICT',
    'money.refund_too_much': 'CONFLICT',
    /** Savings go only into the one contract that brings them back. */
    'money.not_there': 'CONFLICT',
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
  refusals: { ...CALL, ...OTHER },
  input: carrySchema,
  checks: {
    ends_after_it_begins: { at: 'input.rows[]', says: 'it ends before it begins' },
    no_payment_twice: { at: 'input', says: 'the same payment twice' },
  },
  output: z.object({ kept: z.number().int() }),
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
  input: z.object({ key: keySchema }).strict(),
  output: promiseSchema,
  samples: [
    { verdict: 'accept', input: { key: sample.key } },
    { verdict: 'refuse', input: { key: 'Pizza for sam' } },
  ],
});
/**
 * The payer turned round before they signed, so nothing can move. Only for a payment whose signature the part of the app never had: anything that was
 * signed ends when the network says so. One that has moved all the same is answered as it is.
 */
export const MONEY_LET_GO = defineProcedure({
  ...base,
  name: 'money.promises.let_go',
  path: '/s2s/v1/promises/let-go',
  refusals: { ...CALL, ...NOT_FOUND },
  input: z.object({ key: keySchema, because: z.literal('never_signed') }).strict(),
  output: promiseSchema,
  samples: [
    { verdict: 'accept', input: { key: sample.key, because: 'never_signed' } },
    { verdict: 'refuse', input: { key: sample.key, because: 'paid' } },
  ],
});
export const MONEY_PURSE = defineProcedure({
  ...base,
  name: 'money.purse.read',
  path: '/s2s/v1/purse',
  refusals: CALL,
  input: z.object({ userId: userSchema, wallet: walletSchema }).strict(),
  output: purseSchema,
  samples: [
    { verdict: 'accept', input: { userId: NINA, wallet: WALLET } },
    { verdict: 'refuse', input: { userId: NINA, wallet: WALLET.toUpperCase() } },
  ],
});
