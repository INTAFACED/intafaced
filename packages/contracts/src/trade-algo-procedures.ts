import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  algoResultOutputSchema,
  algoScheduleHonestySchema,
  algoStopReasonSchema,
  decimal,
  MAX_ALGO_SEED,
  algoParentOutputSchema,
  algoGetOutputSchema,
  algoPolicyAnswer,
  algoCreateInputSchema,
  algoListAnswer,
} from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_ALGO_PROGRESS = defineProcedure({
  ...base,
  name: 'trade.algo.progress',
  kind: 'query',
  path: 'algo.progress',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ algoId: z.string().min(1) }),
  output: z.object({
    parentId: z.string(),
    status: z.enum(['active', 'paused', 'cancelled', 'completed', 'halted']),
    haltReason: z.string().nullable(),
    stopReason: algoStopReasonSchema,
    childrenEmitted: z.number().int(),
    missesRecorded: z.number().int(),
    slicesPlanned: z.number().int(),
    nextSliceIndex: z.number().int(),
    filledQty: decimal,
    totalQty: decimal,
    ...algoScheduleHonestySchema,
  }),
  samples: [
    { verdict: 'accept', input: { algoId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ALGO_GET = defineProcedure({
  ...base,
  name: 'trade.algo.get',
  kind: 'query',
  path: 'algo.get',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ algoId: z.string().min(1) }),
  output: algoGetOutputSchema,
  samples: [
    { verdict: 'accept', input: { algoId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ALGO_PAUSE = defineProcedure({
  ...base,
  name: 'trade.algo.pause',
  kind: 'mutation',
  path: 'algo.pause',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ algoId: z.string().min(1) }),
  output: algoParentOutputSchema,
  samples: [
    { verdict: 'accept', input: { algoId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ALGO_RESUME = defineProcedure({
  ...base,
  name: 'trade.algo.resume',
  kind: 'mutation',
  path: 'algo.resume',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ algoId: z.string().min(1) }),
  output: algoParentOutputSchema,
  samples: [
    { verdict: 'accept', input: { algoId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ALGO_CANCEL = defineProcedure({
  ...base,
  name: 'trade.algo.cancel',
  kind: 'mutation',
  path: 'algo.cancel',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ algoId: z.string().min(1) }),
  output: algoParentOutputSchema,
  samples: [
    { verdict: 'accept', input: { algoId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ALGO_POLICY = defineProcedure({
  ...base,
  name: 'trade.algo.policy',
  kind: 'query',
  path: 'algo.policy',
  access: { caller: 'public' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: algoPolicyAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_ALGO_LIST = defineProcedure({
  ...base,
  name: 'trade.algo.list',
  kind: 'query',
  path: 'algo.list',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: { 'trade.spot_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    status: z.string().optional(),
    kind: z.string().optional(),
    from: z.string().optional(),
    limit: z.number().int().optional(),
    cursor: z.string().optional(),
  }),
  output: algoListAnswer,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
