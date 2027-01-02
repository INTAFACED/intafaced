import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
/** Only the person loosens their own limit. A program's key may make it stricter where a call says so. */
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'never', check: 'venueTradeClear' } as const;
const TIGHTEN = { ...WRITE, keys: 'only_tighter' } as const;

const owner = z.string().max(64);

export const COOL_DOWN_MODES = ['advisory', 'blocking'] as const;

export const coolDownTermsSchema = z.object({ mode: z.enum(COOL_DOWN_MODES), minutes: z.number().int().min(1).max(1440) });

export const coolDownViewSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  active: coolDownTermsSchema.nullable(),
  pending: z.object({ terms: coolDownTermsSchema.nullable(), effectiveAt: z.string() }).nullable(),
  cooling: z.object({ lossFillId: z.string(), lossAt: z.string(), endsAt: z.string() }).nullable(),
  /** The person asked for no new trades until then. It can't be shortened. */
  held: z.object({ until: z.string() }).nullable().optional(),
});

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const COMMON = {
  'trade.cool_down_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.cool_down_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';

export const COOL_DOWN_GET = defineProcedure({
  ...base,
  name: 'trade.coolDown.get',
  kind: 'query',
  path: 'coolDown.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: coolDownViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

export const COOL_DOWN_SET = defineProcedure({
  ...base,
  name: 'trade.coolDown.set',
  kind: 'mutation',
  path: 'coolDown.set',
  access: TIGHTEN,
  refusals: refuse({ ...COMMON, 'trade.cool_down_field_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner, minutes: z.number(), mode: z.enum(COOL_DOWN_MODES).optional() }),
  output: coolDownViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, minutes: 30 } },
    { verdict: 'accept', input: { owner: OWNER, minutes: 30, mode: 'blocking' } },
    { verdict: 'refuse', input: { owner: OWNER, minutes: '30' } },
    { verdict: 'refuse', input: { owner: OWNER, minutes: 30, mode: 'hard' } },
  ],
});

/** No new trades until a moment within the next 24 hours, whatever the cool-down says. The answer is the hold that stands, which may be a longer one. */
export const COOL_DOWN_HOLD = defineProcedure({
  ...base,
  name: 'trade.coolDown.hold',
  kind: 'mutation',
  path: 'coolDown.hold',
  access: TIGHTEN,
  refusals: refuse({ ...COMMON, 'trade.cool_down_field_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner, until: z.string().datetime() }),
  output: z.object({ until: z.string() }),
  samples: [
    { verdict: 'accept', input: { owner: OWNER, until: '2026-12-25T00:00:00.000Z' } },
    { verdict: 'refuse', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: OWNER, until: 'tomorrow' } },
  ],
});

export const COOL_DOWN_OFF = defineProcedure({
  ...base,
  name: 'trade.coolDown.off',
  kind: 'mutation',
  path: 'coolDown.off',
  access: WRITE,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: coolDownViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});
