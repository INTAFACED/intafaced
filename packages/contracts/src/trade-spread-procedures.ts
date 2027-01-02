import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const owner = z.string().regex(/^0x[0-9a-f]{40}$/);
const decimal = z.string().regex(/^\d{1,20}(\.\d{1,18})?$/);
const id = z.string().uuid();
const account = '0x1111111111111111111111111111111111111111';
const start = z
  .object({
    owner,
    symbol: z.string().min(1).max(80),
    side: z.enum(['buy', 'sell']),
    totalQty: decimal,
    stop: decimal.optional(),
    minutes: z.number().int().min(5).max(180),
    vary: z.boolean(),
    slipBps: z.number().int().min(1).max(300),
    clientAlgoId: z.string().regex(/^spread-[a-zA-Z0-9_-]{1,48}$/),
  })
  .strict();
export type SpreadRequest = z.infer<typeof start>;

const spread = start.extend({
  id,
  status: z.enum(['active', 'sending', 'cancelling', 'completed', 'cancelled', 'failed']),
  paused: z.boolean(),
  pausedByPlatform: z.boolean(),
  createdAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable(),
  pieces: z.number().int(),
  sent: z.number().int(),
  endedAt: z.string().datetime().optional(),
  stopEnded: z.boolean().optional(),
  /** The order the next piece depends on, not proof it still stands. Null means none, absent means unknown. */
  monitoredStopId: z
    .string()
    .regex(/^0x[0-9a-f]{32}$/)
    .nullable()
    .optional(),
  filled: decimal,
  average: decimal.nullable(),
  fillIds: z.array(z.string()),
  childIds: z.array(z.string()),
});
export type SpreadOrder = z.infer<typeof spread>;

const refusals = { 'trade.algo_bad_state': 'BAD_REQUEST', 'trade.user_venue_off': 'SERVICE_UNAVAILABLE' } as const;
const written = z.object({ id });
const example = {
  owner: account,
  symbol: 'BTC-PERP',
  side: 'buy',
  totalQty: '3',
  minutes: 30,
  vary: false,
  slipBps: 50,
  clientAlgoId: 'spread-1',
};
export const TRADE_SPREAD_START = defineProcedure({
  ...base,
  name: 'trade.spread.start',
  path: 'spread.start',
  kind: 'mutation',
  access: { caller: 'person', scope: 'trade:write', check: 'venueTradeClear' },
  refusals,
  input: start,
  output: written,
  samples: [
    { verdict: 'accept', input: example },
    { verdict: 'refuse', input: { ...example, minutes: 0 } },
  ],
});
export const TRADE_SPREAD_LIST = defineProcedure({
  ...base,
  name: 'trade.spread.list',
  path: 'spread.list',
  kind: 'query',
  access: { caller: 'person', scope: 'trade:read' },
  refusals,
  input: z.object({ owner }).strict(),
  output: z.object({ orders: z.array(spread), asOf: z.string().datetime() }),
  samples: [
    { verdict: 'accept', input: { owner: account } },
    { verdict: 'refuse', input: { owner: '' } },
  ],
});
const one = { owner: account, id: '11111111-1111-4111-8111-111111111111', action: 'stop' };
export const TRADE_SPREAD_CHANGE = defineProcedure({
  ...base,
  name: 'trade.spread.change',
  path: 'spread.change',
  kind: 'mutation',
  access: { caller: 'person', scope: 'trade:write' },
  refusals,
  input: z.union([
    z.object({ owner, id, action: z.enum(['pause', 'resume', 'stop']) }).strict(),
    z.object({ owner, clientAlgoId: start.shape.clientAlgoId, action: z.literal('settle') }).strict(),
  ]),
  output: z.object({ id: id.nullable() }),
  samples: [
    { verdict: 'accept', input: one },
    { verdict: 'accept', input: { owner: account, clientAlgoId: example.clientAlgoId, action: 'settle' } },
    { verdict: 'refuse', input: { ...one, action: 'start' } },
  ],
});
