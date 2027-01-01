import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
/** Only the person loosens their own limit. A program's key may make it stricter where a call says so. */
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'never', check: 'venueTradeClear' } as const;
const TIGHTEN = { ...WRITE, keys: 'only_tighter' } as const;

const decimal = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
const owner = z.string().max(64);

export const DAILY_LOSS_MODES = ['advisory', 'blocking'] as const;

export const dailyLossTermsSchema = z.object({ mode: z.enum(DAILY_LOSS_MODES), limit: decimal });

export const dailyLossViewSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  asset: z.string().nullable(),
  active: dailyLossTermsSchema.nullable(),
  pending: z.object({ terms: dailyLossTermsSchema.nullable(), effectiveAt: z.string() }).nullable(),
  today: z
    .object({
      /** Closed trades, fees, funding and what open positions moved since the day began. Null: it couldn't be read. */
      loss: decimal.nullable(),
      /** What `loss` counts from: 00:00 UTC, or the moment a copy of an account was made after it. */
      since: z.string(),
      asOf: z.string().nullable(),
      resetsAt: z.string(),
      /** Under a limit that stops new trades this stays true until the day resets, also when the loss gets smaller again. */
      reached: z.boolean(),
      reachedAt: z.string().nullable().optional(),
    })
    .nullable(),
});

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const COMMON = {
  /** Nobody can say right now. From a call that changes the limit it also means that nothing was changed. */
  'trade.daily_loss_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.daily_loss_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';

export const DAILY_LOSS_GET = defineProcedure({
  ...base,
  name: 'trade.dailyLoss.get',
  kind: 'query',
  path: 'dailyLoss.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner, terms: z.boolean().optional() }),
  output: dailyLossViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'accept', input: { owner: OWNER, terms: true } },
    { verdict: 'refuse', input: { owner: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const DAILY_LOSS_SET = defineProcedure({
  ...base,
  name: 'trade.dailyLoss.set',
  kind: 'mutation',
  path: 'dailyLoss.set',
  access: TIGHTEN,
  refusals: refuse({ ...COMMON, 'trade.daily_loss_field_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner, limit: z.string().max(64), mode: z.enum(DAILY_LOSS_MODES).optional() }),
  output: dailyLossViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, limit: '250' } },
    { verdict: 'accept', input: { owner: OWNER, limit: '100.5', mode: 'blocking' } },
    { verdict: 'refuse', input: { owner: OWNER, limit: '100', mode: 'hard' } },
    { verdict: 'refuse', input: { owner: OWNER } },
  ],
});

/**
 * The same limit, from the next day on (00:00 UTC): today stays as it is, also when it has lost more already. A looser one still waits its 24 hours.
 * A call of its own, because a service that doesn't know it has to refuse: one that ignored a word in `set` would stop new trades at once.
 */
export const DAILY_LOSS_SET_FOR_TOMORROW = defineProcedure({
  ...base,
  name: 'trade.dailyLoss.setForTomorrow',
  kind: 'mutation',
  path: 'dailyLoss.setForTomorrow',
  access: TIGHTEN,
  refusals: refuse({ ...COMMON, 'trade.daily_loss_field_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner, limit: z.string().max(64), mode: z.enum(DAILY_LOSS_MODES).optional() }),
  output: dailyLossViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, limit: '250', mode: 'blocking' } },
    { verdict: 'refuse', input: { owner: OWNER, limit: '100', mode: 'hard' } },
    { verdict: 'refuse', input: { owner: OWNER } },
  ],
});

export const DAILY_LOSS_OFF = defineProcedure({
  ...base,
  name: 'trade.dailyLoss.off',
  kind: 'mutation',
  path: 'dailyLoss.off',
  access: WRITE,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: dailyLossViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});
