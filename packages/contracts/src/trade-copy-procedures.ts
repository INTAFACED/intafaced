import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;

const decimal = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
const money = z.object({ amount: decimal, asset: z.string().min(1) });

export const MY_COPY_FEES_MAX = 200;

export const copyFeeShareStateSchema = z.union([
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('recording') }),
  z.object({ state: z.literal('waiting_collection'), share: money, shareBps: z.number().int().min(0).max(10_000) }),
  z.object({ state: z.literal('owed'), share: money, shareBps: z.number().int().min(0).max(10_000), ledgerKey: z.string().min(1) }),
  z.object({ state: z.literal('not_owed'), reason: z.enum(['cap_reached', 'zero_share']) }),
]);

export const copiedFillFeesSchema = z.object({
  fillId: z.string().min(1),
  followId: z.string().min(1),
  symbol: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  amount: decimal,
  price: decimal,
  filledAt: z.string(),
  venueFee: money,
  builderFee: money,
  lead: z.object({ leaderRef: z.string().nullable(), displayName: z.string().nullable() }),
  feeShare: copyFeeShareStateSchema,
});

export const myCopyFeesSchema = z.object({
  asOf: z.string(),
  venue: z.object({ name: z.string().min(1), test: z.boolean() }).nullable(),
  rows: z.array(copiedFillFeesSchema),
});

const refuse = (map: Record<string, 'BAD_REQUEST' | 'PRECONDITION_FAILED'>): Refusals => Object.freeze(map);

export const COPY_MY_COPY_FEES = defineProcedure({
  ...base,
  name: 'trade.copy.myCopyFees',
  kind: 'query',
  path: 'copy.myCopyFees',
  access: READ,
  refusals: refuse({
    'trade.copy_limit_missing': 'BAD_REQUEST',
    'trade.copy_unavailable': 'PRECONDITION_FAILED',
  }),
  input: z.object({ limit: z.number().int().min(1).max(MY_COPY_FEES_MAX) }),
  output: myCopyFeesSchema,
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: {} },
  ],
});
