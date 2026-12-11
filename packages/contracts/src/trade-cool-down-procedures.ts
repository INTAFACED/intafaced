import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

// "Cool down after a loss" (J-derivatives-35 #7) on the person's own venue account: off until set; for `minutes` after
// a losing close an opening order warns ("advisory") or is refused ("blocking"); a loosening waits 24 hours.

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', module: 'trade' } as const;

const owner = z.string().max(64);

export const COOL_DOWN_MODES = ['advisory', 'blocking'] as const;

export const coolDownTermsSchema = z.object({ mode: z.enum(COOL_DOWN_MODES), minutes: z.number().int().min(1).max(1440) });

export const coolDownViewSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  active: coolDownTermsSchema.nullable(),
  pending: z.object({ terms: coolDownTermsSchema.nullable(), effectiveAt: z.string() }).nullable(),
  /** The losing close whose cool-down runs now, and when it ends; null when none does. */
  cooling: z.object({ lossFillId: z.string(), lossAt: z.string(), endsAt: z.string() }).nullable(),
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
  access: WRITE,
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
