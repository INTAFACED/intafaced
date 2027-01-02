import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  amountSchema,
  daySchema,
  fillSchema,
  fromSavingsSchema,
  idSchema,
  instantSchema,
  numberSchema,
  overviewSchema,
  planSchema,
  signatureSchema,
  signedSchema,
  toSignSchema,
} from './schemas.js';

/** Behind the front door's `/api/savings`. Every call is one signed-in person's; what isn't theirs answers `not_found`. */
const base = { service: 'svc-savings', transport: 'http', access: { caller: 'signedIn' } } as const;
const WHO = { 'savings.sign_in': 'UNAUTHORIZED', 'savings.wallet_unavailable': 'SERVICE_UNAVAILABLE' } as const;
const CALL = { ...WHO, 'savings.input_invalid': 'BAD_REQUEST', 'savings.no_wallet': 'PRECONDITION_FAILED' } as const;
/** Nobody can see the network, or what is promised out of the wallet. Nothing was done, and the same call asks again. */
const UNSEEN = { 'savings.unseen': 'SERVICE_UNAVAILABLE' } as const;
const NOT_FOUND = { 'savings.not_found': 'NOT_FOUND' } as const;

const ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const SIGNED = `0x${'11'.repeat(65)}`;

export const SAVINGS_READ = defineProcedure({
  ...base,
  name: 'savings.overview.read',
  method: 'GET',
  path: '/v1/overview',
  refusals: WHO,
  output: overviewSchema,
});

/** What lay in the wallet and in savings as a day began and as it ended. `day`: `2026-12-31`, by the clock of UTC. */
export const SAVINGS_DAY = defineProcedure({
  ...base,
  name: 'savings.days.read',
  method: 'GET',
  path: '/v1/days/:day',
  params: z.object({ day: z.string() }),
  refusals: { ...WHO, 'savings.input_invalid': 'BAD_REQUEST' },
  output: daySchema,
});

/** What there is to sign for it to be switched on, or for another level. Nothing changes before it is signed. */
export const SAVINGS_WORDS = defineProcedure({
  ...base,
  name: 'savings.plans.create',
  method: 'POST',
  path: '/v1/plans',
  refusals: {
    ...CALL,
    ...UNSEEN,
    /** The same id with another level. */
    'savings.id_used': 'CONFLICT',
    'savings.too_much': 'BAD_REQUEST',
  },
  input: z.object({ id: idSchema, keep: amountSchema, most: amountSchema.optional() }).strict(),
  output: z.object({ id: idSchema, plan: planSchema, toSign: z.array(toSignSchema) }),
  samples: [
    { verdict: 'accept', input: { id: ID, keep: '200' } },
    { verdict: 'accept', input: { id: ID, keep: '0', most: '1000.5' } },
    { verdict: 'refuse', input: { id: ID, keep: 200 } },
    { verdict: 'refuse', input: { keep: '200' } },
  ],
});
export const SAVINGS_SIGN = defineProcedure({
  ...base,
  name: 'savings.plans.sign',
  method: 'POST',
  path: '/v1/plans/:id/sign',
  params: z.object({ id: z.string() }),
  refusals: {
    ...CALL,
    ...UNSEEN,
    ...NOT_FOUND,
    'savings.signature_wrong': 'BAD_REQUEST',
    /** Another one was signed since. */
    'savings.plan_over': 'CONFLICT',
    /** They froze their account. */
    'savings.frozen': 'FORBIDDEN',
  },
  input: z.object({ signatures: z.array(signedSchema).min(1).max(3) }).strict(),
  output: overviewSchema,
  samples: [
    { verdict: 'accept', input: { signatures: [{ part: 'plan', signature: SIGNED }] } },
    { verdict: 'refuse', input: { signatures: [] } },
    { verdict: 'refuse', input: { signatures: [{ part: 'all', signature: SIGNED }] } },
  ],
});

/** Off at once: from this answer on nothing goes in, and everything inside comes back. What they sign afterwards makes it certain without us. */
export const SAVINGS_OFF = defineProcedure({
  ...base,
  name: 'savings.off.create',
  method: 'POST',
  path: '/v1/off',
  refusals: { ...CALL, 'savings.not_on': 'CONFLICT' },
  input: z.object({}).strict().optional(),
  output: z.object({ toSign: z.array(toSignSchema), overview: overviewSchema }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { all: true } },
  ],
});
/**
 * What is left to sign for savings that are off already. It switches nothing off: once they are on again, or after it was signed, there is nothing to sign.
 */
export const SAVINGS_OFF_WORDS = defineProcedure({
  ...base,
  name: 'savings.off.read',
  method: 'GET',
  path: '/v1/off',
  refusals: CALL,
  output: z.object({ toSign: z.array(toSignSchema), overview: overviewSchema }),
});
export const SAVINGS_OFF_SIGN = defineProcedure({
  ...base,
  name: 'savings.off.sign',
  method: 'POST',
  path: '/v1/off/sign',
  refusals: { ...CALL, 'savings.signature_wrong': 'BAD_REQUEST', 'savings.not_on': 'CONFLICT' },
  input: z.object({ signature: signatureSchema }).strict(),
  output: overviewSchema,
  samples: [
    { verdict: 'accept', input: { signature: SIGNED } },
    { verdict: 'refuse', input: {} },
  ],
});

/**
 * Before a payment from the wallet that needs more than is free there. `need`: what has to be free for it. The same id again is the same one, so a lost
 * answer costs nothing. It moves money only into the person's own wallet, so nothing has to be signed.
 */
export const SAVINGS_FILL = defineProcedure({
  ...base,
  name: 'savings.fills.create',
  method: 'POST',
  path: '/v1/fills',
  refusals: {
    ...CALL,
    ...UNSEEN,
    'savings.id_used': 'CONFLICT',
    'savings.amount_zero': 'BAD_REQUEST',
    /** Wallet and savings together don't have it. */
    'savings.not_enough': 'CONFLICT',
    /** They have it, and the pool can't pay it out right now. */
    'savings.pool_short': 'CONFLICT',
    'savings.must_sign': 'CONFLICT',
  },
  /**
   * `pays`: the number that the payment has at the dollars, as its wallet signs it. By it the money is kept for exactly this payment until that is laid
   * aside or gone. Without it nobody can see when it is paid, and the money is kept for the whole while. Asked again with the same number, only the last one
   * counts.
   */
  input: z.object({ id: idSchema, need: amountSchema, pays: numberSchema.optional() }).strict(),
  output: fillSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, need: '42.5' } },
    { verdict: 'accept', input: { id: ID, need: '42.5', pays: `0x${'1f'.repeat(32)}` } },
    { verdict: 'refuse', input: { id: ID, need: '42.5', pays: '1' } },
    { verdict: 'refuse', input: { id: ID, need: '-1' } },
    { verdict: 'refuse', input: { id: 'x', need: '1' } },
  ],
});
/**
 * For a payment that takes what the wallet lacks out of savings itself, in the same transaction that pays. Nothing moves here. `keep`: the person has said
 * yes to it, so this much is kept for the payment with this number until the dollars take it, or until `diesAt`, when they don't take it any more. One at a
 * time. The same again is the same one. `over`: nothing of the payment with this number can go any more, so what was kept for it is free before the rest.
 */
export const SAVINGS_BESIDE = defineProcedure({
  ...base,
  name: 'savings.beside.create',
  method: 'POST',
  path: '/v1/beside',
  refusals: {
    ...CALL,
    ...UNSEEN,
    'savings.amount_zero': 'BAD_REQUEST',
    'savings.not_enough': 'CONFLICT',
    'savings.pool_short': 'CONFLICT',
    /** They are off, or were never on. */
    'savings.must_sign': 'CONFLICT',
    /** They are moving, or kept for another payment. */
    'savings.busy': 'CONFLICT',
  },
  input: z
    .object({
      amount: amountSchema,
      keep: z.object({ pays: numberSchema, diesAt: instantSchema }).strict().optional(),
      over: numberSchema.optional(),
    })
    .strict(),
  output: fromSavingsSchema,
  samples: [
    { verdict: 'accept', input: { amount: '25' } },
    { verdict: 'accept', input: { amount: '25', keep: { pays: `0x${'1f'.repeat(32)}`, diesAt: '2027-01-02T06:30:00.000Z' } } },
    { verdict: 'accept', input: { amount: '25', over: `0x${'1f'.repeat(32)}` } },
    { verdict: 'refuse', input: { amount: 25 } },
    { verdict: 'refuse', input: { amount: '25', keep: { pays: '1', diesAt: '2027-01-02T06:30:00.000Z' } } },
  ],
});
/**
 * What can happen to savings, tried out on a pool of one's own on the practice network. `month`: a month's interest arrives at once. `dry`: the borrower
 * takes all that is there, so nothing can leave. `calm`: it pays back. `loss`: a twentieth of what is lent is lost for good.
 */
export const SAVINGS_TRY = defineProcedure({
  ...base,
  name: 'savings.practice.try',
  method: 'POST',
  path: '/v1/practice',
  refusals: { ...CALL, ...UNSEEN, 'savings.no_practice': 'CONFLICT' },
  input: z.object({ what: z.enum(['month', 'dry', 'calm', 'loss']) }).strict(),
  output: overviewSchema,
  samples: [
    { verdict: 'accept', input: { what: 'dry' } },
    { verdict: 'refuse', input: { what: 'gift' } },
  ],
});
export const SAVINGS_FILL_READ = defineProcedure({
  ...base,
  name: 'savings.fills.read',
  method: 'GET',
  path: '/v1/fills/:id',
  params: z.object({ id: z.string() }),
  refusals: { ...WHO, ...NOT_FOUND },
  output: fillSchema,
});
