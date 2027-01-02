import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
/** Where the share goes is the person's word, and so is letting a week pass. */
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'never', check: 'venueTradeClear' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().max(64);
const owner = z.string().max(64);
const maybeKnown = z.union([z.object({ known: z.literal(true), value: decimal }), z.object({ known: z.literal(false) })]);

export const PROFIT_LOCK_OFFER_STATES = ['ready', 'declined', 'signed'] as const;

export const PROFIT_LOCK_UNREAD = ['rate_limited', 'refused', 'no_answer'] as const;

export const profitLockOfferSchema = z.object({
  offerKey: z.string(),
  weekFrom: z.string(),
  profit: decimal,
  target: decimal,
  share: decimal,
  amount: decimal,
  coldWallet: z.string(),
  state: z.enum(PROFIT_LOCK_OFFER_STATES),
  withdrawalKey: z.string(),
  nonce: z.string().nullable(),
  at: z.string(),
});

export const profitLockWithdrawalSchema = z.object({
  amount: decimal,
  cut: z.boolean(),
  free: decimal,
  withdrawable: decimal,
  fee: maybeKnown,
  networkFee: maybeKnown,
  asOf: z.string(),
});

const venueSchema = z.object({ id: z.string(), name: z.string(), test: z.boolean() });

export const profitLockViewSchema = z.object({
  venue: venueSchema,
  owner: z.string(),
  asset: z.string(),
  lockId: z.string().nullable(),
  setting: z.object({ target: decimal, share: decimal, coldWallet: z.string(), savedAt: z.string() }).nullable(),
  week: z.object({
    from: z.string(),
    readable: z.boolean(),
    unread: z.enum(PROFIT_LOCK_UNREAD).nullable(),
    profit: decimal.nullable(),
    asOf: z.string().nullable(),
    lastReadAt: z.string().nullable(),
  }),
  offer: profitLockOfferSchema.nullable(),
  withdrawal: profitLockWithdrawalSchema.nullable(),
});

const refuse = (map: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals =>
  Object.freeze(map);

const COMMON = {
  'trade.profit_lock_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.profit_lock_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';
const COLD = '0x2222222222222222222222222222222222222222';

export const PROFIT_LOCK_GET = defineProcedure({
  ...base,
  name: 'trade.profitLock.get',
  kind: 'query',
  path: 'profitLock.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: profitLockViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PROFIT_LOCK_SET = defineProcedure({
  ...base,
  name: 'trade.profitLock.set',
  kind: 'mutation',
  path: 'profitLock.set',
  access: WRITE,
  refusals: refuse({
    ...COMMON,
    'trade.profit_lock_field_invalid': 'BAD_REQUEST',
    'trade.profit_lock_address_ours': 'BAD_REQUEST',
    'trade.profit_lock_address_mistyped': 'BAD_REQUEST',
  }),
  input: z.object({ owner, target: typed, share: typed, coldWallet: typed }),
  output: profitLockViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, target: '200', share: '50', coldWallet: COLD } },
    { verdict: 'refuse', input: { owner: OWNER, target: '200' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PROFIT_LOCK_DECLINE = defineProcedure({
  ...base,
  name: 'trade.profitLock.decline',
  kind: 'mutation',
  path: 'profitLock.decline',
  access: WRITE,
  refusals: refuse({ ...COMMON, 'trade.profit_lock_no_offer': 'CONFLICT' }),
  input: z.object({ owner, offerKey: z.string().min(1).max(256) }),
  output: profitLockViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, offerKey: `profit-lock:u:test-venue-sim:${OWNER}:2026-11-23T00:00:00.000Z` } },
    { verdict: 'refuse', input: { owner: OWNER, offerKey: '' } },
    { verdict: 'refuse', input: {} },
  ],
});
