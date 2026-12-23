import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { decimalOrBlank, gridAnswer, gridWithdrawalAnswer } from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_BOTS_GRID_STOP = defineProcedure({
  ...base,
  name: 'trade.bots.grid.stop',
  kind: 'mutation',
  path: 'bots.grid.stop',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ botId: z.string().min(1).max(64) }),
  output: gridAnswer,
  samples: [
    { verdict: 'accept', input: { botId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_BOTS_GRID_WITHDRAW_PROFIT = defineProcedure({
  ...base,
  name: 'trade.bots.grid.withdrawProfit',
  kind: 'mutation',
  path: 'bots.grid.withdrawProfit',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({
    botId: z.string().min(1).max(64),
    requestId: z.string().min(8).max(120),
    asset: z.string().min(2).max(16),
    amount: decimalOrBlank,
    stepUpApprovalId: z.string().max(128).optional().nullable(),
  }),
  output: gridWithdrawalAnswer,
  samples: [
    { verdict: 'accept', input: { botId: 'USDC', requestId: 'ethereum', asset: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_BOTS_GRID_CREATE = defineProcedure({
  ...base,
  name: 'trade.bots.grid.create',
  kind: 'mutation',
  path: 'bots.grid.create',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({
    clientRequestId: z.string().min(8).max(120),
    symbol: z.string().min(3).max(64),
    lowerPrice: decimalOrBlank,
    upperPrice: decimalOrBlank,
    gridCount: z.number().int().optional().nullable(),
    investment: decimalOrBlank,
    owner: z.string().max(64).optional().nullable(),
  }),
  output: gridAnswer,
  samples: [
    { verdict: 'accept', input: { clientRequestId: 'ethereum', symbol: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_BOTS_GRID_GET = defineProcedure({
  ...base,
  name: 'trade.bots.grid.get',
  kind: 'query',
  path: 'bots.grid.get',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ botId: z.string().min(1).max(64), prepare: z.boolean().optional() }),
  output: gridAnswer,
  samples: [
    { verdict: 'accept', input: { botId: 'USDC' } },
    { verdict: 'accept', input: { botId: 'USDC', prepare: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_BOTS_GRID_LIST = defineProcedure({
  ...base,
  name: 'trade.bots.grid.list',
  kind: 'query',
  path: 'bots.grid.list',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(gridAnswer),
  samples: [{ verdict: 'accept' }],
});
