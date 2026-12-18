import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', module: 'trade' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const status = z.enum(['signing', 'initializing', 'running', 'paused_range', 'stopped']);

export const venueGridSchema = z.object({
  botId: z.string(),
  clientRequestId: z.string(),
  symbol: z.string(),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  lowerPrice: decimal,
  upperPrice: decimal,
  gridCount: z.number().int(),
  investment: decimal,
  reinitCount: z.number().int(),
  status,
  statusReason: z.string().nullable(),
  reserve: z.null(),
  levels: z.array(
    z.object({
      index: z.number().int(),
      price: decimal,
      qty: decimal,
      hold: decimal,
      openOrder: z.object({ side: z.enum(['buy', 'sell']), orderId: z.string(), clientOrderId: z.string() }).nullable(),
    }),
  ),
  orders: z.array(
    z.object({
      clientOrderId: z.string(),
      orderId: z.string(),
      levelIndex: z.number().int(),
      side: z.enum(['buy', 'sell']),
      cycle: z.number().int(),
      price: decimal,
      qty: decimal,
      holdAmount: decimal,
      status: z.enum(['open', 'filled', 'partial', 'cancelled']),
      pairProfit: decimal.nullable(),
    }),
  ),
  gridProfit: decimal,
  withdrawableProfit: decimal,
  closedPairs: z.number().int(),
  gridApr: z.union([
    z.object({ state: z.literal('under_a_day'), percent: z.null() }),
    z.object({ state: z.literal('set'), percent: decimal }),
  ]),
  createdAt: z.string(),
  venue: z.object({
    id: z.string(),
    name: z.string(),
    test: z.boolean(),
    owner: z.string(),
    agentAddress: z.string(),
    agentName: z.string(),
    validUntil: z.string().nullable().optional(),
    renewBefore: z.string().nullable().optional(),
    needsRenewal: z.boolean().optional(),
  }),
  next: z
    .object({
      step: z.enum(['approve_agent', 'revoke_agent']).optional(),
      actionKey: z.string(),
      digest: z.string(),
      typedData: z.object({
        domain: z.record(z.string(), z.union([z.string(), z.number()])),
        types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
        primaryType: z.string(),
        message: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      }),
    })
    .nullable(),
  fees: z.array(z.object({ asset: z.string(), venueFee: decimal, builderFee: decimal })),
});

const refuse = (map: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals =>
  Object.freeze(map);

export const GRID_SUBMIT_PERMISSION = defineProcedure({
  ...base,
  name: 'trade.bots.grid.submitPermission',
  kind: 'mutation',
  path: 'bots.grid.submitPermission',
  access: WRITE,
  refusals: refuse({
    'trade.grid_not_found': 'NOT_FOUND',
    'trade.bots_grid_not_signing': 'CONFLICT',
    'trade.grid_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.bots_grid_agent_key_unset': 'BAD_REQUEST',
    'trade.bots_grid_venue_unreadable': 'SERVICE_UNAVAILABLE',
  }),
  input: z.object({
    botId: z.string().min(1).max(64),
    actionKey: z.string().min(3).max(200),
    signature: z.object({
      digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
      signedBy: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    }),
  }),
  output: venueGridSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        botId: '0f6c0b6e-1c2d-5e3f-8a4b-5c6d7e8f9a0b',
        actionKey: 'grid-agent:0x1111111111111111111111111111111111111111:0x2222222222222222222222222222222222222222',
        signature: {
          digest: `0x${'ab'.repeat(32)}`,
          signature: `0x${'cd'.repeat(65)}`,
          signedBy: '0x1111111111111111111111111111111111111111',
        },
      },
    },
    { verdict: 'refuse', input: { botId: 'x', actionKey: 'grid-agent:x', signature: { digest: '0x1', signature: '0x', signedBy: 'me' } } },
    { verdict: 'refuse', input: {} },
  ],
});

export const gridExitsSchema = z.object({
  stopBelow: decimal.nullable(),
  stopAbove: decimal.nullable(),
  rsi: z.object({ source: z.null() }),
});

const exitPrice = z.string().max(64).optional().nullable();

export const GRID_SET_EXITS = defineProcedure({
  ...base,
  name: 'trade.bots.grid.setExits',
  kind: 'mutation',
  path: 'bots.grid.setExits',
  access: WRITE,
  refusals: refuse({
    'trade.grid_not_found': 'NOT_FOUND',
    'trade.grid_not_running': 'CONFLICT',
    'trade.grid_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.bots_grid_rsi_source_not_set': 'BAD_REQUEST',
    'trade.bots_grid_exit_price_invalid': 'BAD_REQUEST',
    'trade.bots_verification_insufficient': 'FORBIDDEN',
    'trade.bots_verification_level_not_set': 'FORBIDDEN',
  }),
  input: z.object({
    botId: z.string().min(1).max(64),
    stopBelow: exitPrice,
    stopAbove: exitPrice,
    rsiBelow: exitPrice,
    rsiAbove: exitPrice,
  }),
  output: gridExitsSchema,
  samples: [
    { verdict: 'accept', input: { botId: '0f6c0b6e-1c2d-5e3f-8a4b-5c6d7e8f9a0b', stopBelow: '58000', stopAbove: null } },
    { verdict: 'accept', input: { botId: '0f6c0b6e-1c2d-5e3f-8a4b-5c6d7e8f9a0b', rsiBelow: '30' } },
    { verdict: 'refuse', input: { botId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const GRID_SET_IDLE_YIELD = defineProcedure({
  ...base,
  name: 'trade.bots.grid.setIdleYield',
  kind: 'mutation',
  path: 'bots.grid.setIdleYield',
  access: WRITE,
  refusals: refuse({
    'trade.grid_not_found': 'NOT_FOUND',
    'trade.grid_not_running': 'CONFLICT',
    'trade.grid_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.bots_grid_idle_yield_unwired': 'BAD_REQUEST',
    'trade.bots_verification_insufficient': 'FORBIDDEN',
    'trade.bots_verification_level_not_set': 'FORBIDDEN',
  }),
  input: z.object({ botId: z.string().min(1).max(64), on: z.boolean() }),
  output: z.object({ on: z.literal(false) }),
  samples: [
    { verdict: 'accept', input: { botId: '0f6c0b6e-1c2d-5e3f-8a4b-5c6d7e8f9a0b', on: true } },
    { verdict: 'refuse', input: { botId: '0f6c0b6e-1c2d-5e3f-8a4b-5c6d7e8f9a0b' } },
    { verdict: 'refuse', input: {} },
  ],
});
