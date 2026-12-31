import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
/** Only the person loosens their own limit. A program's key may make it stricter where a call says so. */
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'never', check: 'venueTradeClear' } as const;
const TIGHTEN = { ...WRITE, keys: 'only_tighter' } as const;

const owner = z.string().max(64);

export const TRADE_LIMIT_MODES = ['advisory', 'blocking'] as const;
export const TRADE_LIMIT_MAX = 1000;

const cap = z.number().int().min(1).max(TRADE_LIMIT_MAX).nullable();

export const tradeLimitTermsSchema = z.object({ mode: z.enum(TRADE_LIMIT_MODES), perHour: cap, perDay: cap });

export const tradeLimitViewSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  active: tradeLimitTermsSchema.nullable(),
  pending: z.object({ terms: tradeLimitTermsSchema.nullable(), effectiveAt: z.string() }).nullable(),
  countsFrom: z.string().nullable(),
  counted: z
    .object({
      asOf: z.string(),
      hour: z.object({ count: z.number().int(), clearsAt: z.string().nullable() }),
      day: z.object({ count: z.number().int(), since: z.string(), resetsAt: z.string() }),
      reached: z.enum(['hour', 'day']).nullable(),
      clearsAt: z.string().nullable(),
    })
    .nullable(),
});

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const COMMON = {
  'trade.trade_limit_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.trade_limit_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';

export const TRADE_LIMIT_GET = defineProcedure({
  ...base,
  name: 'trade.tradeLimit.get',
  kind: 'query',
  path: 'tradeLimit.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: tradeLimitViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TRADE_LIMIT_SET = defineProcedure({
  ...base,
  name: 'trade.tradeLimit.set',
  kind: 'mutation',
  path: 'tradeLimit.set',
  access: TIGHTEN,
  refusals: refuse({ ...COMMON, 'trade.trade_limit_field_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner, perHour: z.number().nullable(), perDay: z.number().nullable(), mode: z.enum(TRADE_LIMIT_MODES).optional() }),
  output: tradeLimitViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, perHour: 3, perDay: 10 } },
    { verdict: 'accept', input: { owner: OWNER, perHour: null, perDay: 10, mode: 'blocking' } },
    { verdict: 'refuse', input: { owner: OWNER, perHour: '3', perDay: 10 } },
    { verdict: 'refuse', input: { owner: OWNER, perHour: 3, perDay: 10, mode: 'hard' } },
  ],
});

export const TRADE_LIMIT_OFF = defineProcedure({
  ...base,
  name: 'trade.tradeLimit.off',
  kind: 'mutation',
  path: 'tradeLimit.off',
  access: WRITE,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: tradeLimitViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});
