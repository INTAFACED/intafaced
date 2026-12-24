import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  convertPairsOutput,
  decimal,
  limitConvertOutput,
  convertQuoteOutput,
  convertAcceptInput,
  convertTradeOutput,
} from './trade-call-schemas.js';
import { orderSideSchema } from './order-enums.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_CONVERT_PAIRS = defineProcedure({
  ...base,
  name: 'trade.convert.pairs',
  kind: 'query',
  path: 'convert.pairs',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: convertPairsOutput,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_CONVERT_LIMITS = defineProcedure({
  ...base,
  name: 'trade.convert.limits',
  kind: 'query',
  path: 'convert.limits',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: z.array(limitConvertOutput),
  samples: [{ verdict: 'accept' }],
});

export const TRADE_CONVERT_LIMIT_PLACE = defineProcedure({
  ...base,
  name: 'trade.convert.limitPlace',
  kind: 'mutation',
  path: 'convert.limitPlace',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    symbol: z.string().min(3),
    side: z.enum(['buy', 'sell']),
    amount: decimal,
    targetRate: decimal,
    clientLimitId: z.string().min(8).max(64),
  }),
  output: limitConvertOutput,
  samples: [
    { verdict: 'accept', input: { symbol: 'USDC', side: 'buy', amount: '1', targetRate: '1', clientLimitId: 'ethereum' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_CONVERT_LIMIT_CANCEL = defineProcedure({
  ...base,
  name: 'trade.convert.limitCancel',
  kind: 'mutation',
  path: 'convert.limitCancel',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ id: z.string().uuid() }),
  output: limitConvertOutput,
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_CONVERT_ROUTE = defineProcedure({
  ...base,
  name: 'trade.convert.route',
  kind: 'query',
  path: 'convert.route',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ from: z.string().regex(/^[A-Z0-9]{2,12}$/), to: z.string().regex(/^[A-Z0-9]{2,12}$/) }),
  output: z.object({ kind: z.literal('direct'), symbol: z.string(), side: z.enum(['buy', 'sell']) }),
  samples: [
    { verdict: 'accept', input: { from: 'USDC', to: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const lifecycle = z.enum(['quoted', 'accepted', 'settled', 'refused', 'expired', 'unknown']);

export const historyRow = z.object({
  quoteId: z.string(),
  inAsset: z.string(),
  outAsset: z.string(),
  inAmount: decimal,
  outAmount: decimal,
  lifecycle,
  createdAt: z.string(),
  expiresAt: z.string(),
  acceptedAt: z.string().nullable(),
  settledAt: z.string().nullable(),
});

export const TRADE_CONVERT_LIST = defineProcedure({
  ...base,
  name: 'trade.convert.list',
  kind: 'query',
  path: 'convert.list',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    from: z.string().optional(),
    to: z.string().optional(),
    limit: z.number().int().optional(),
    cursor: z.string().optional(),
  }),
  output: z.object({ rows: z.array(historyRow), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_CONVERT_QUOTE = defineProcedure({
  ...base,
  name: 'trade.convert.quote',
  kind: 'query',
  path: 'convert.quote',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({
    symbol: z.string().min(3),
    side: orderSideSchema,
    qty: decimal.optional(),
    quoteQty: decimal.optional(),
  }),
  output: convertQuoteOutput,
  samples: [
    { verdict: 'accept', input: { symbol: 'USDC', side: 'buy' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_CONVERT_ACCEPT = defineProcedure({
  ...base,
  name: 'trade.convert.accept',
  kind: 'mutation',
  path: 'convert.accept',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: convertAcceptInput,
  output: convertTradeOutput,
  samples: [
    { verdict: 'accept', input: { quoteId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
