import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  decimal,
  otcAcceptAnswer,
  otcConvertBoundsAnswer,
  otcMakersAnswer,
  otcSettleAnswer,
  otcConvertQuoteAnswer,
  otcDeskStatusAnswer,
} from './trade-call-schemas.js';
import { orderSideSchema } from './order-enums.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_OTC_MAKERS_LIST = defineProcedure({
  ...base,
  name: 'trade.otc.makers.list',
  kind: 'query',
  path: 'otc.makers.list',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: otcMakersAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_OTC_SETTLE = defineProcedure({
  ...base,
  name: 'trade.otc.settle',
  kind: 'mutation',
  path: 'otc.settle',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z.object({ quoteId: z.string().guid() }).strict(),
  output: otcSettleAnswer,
  samples: [
    { verdict: 'accept', input: { quoteId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_OTC_CONVERT_BOUNDS = defineProcedure({
  ...base,
  name: 'trade.otc.convertBounds',
  kind: 'query',
  path: 'otc.convertBounds',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: otcConvertBoundsAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_OTC_CONVERT_QUOTE = defineProcedure({
  ...base,
  name: 'trade.otc.convertQuote',
  kind: 'mutation',
  path: 'otc.convertQuote',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: z
    .object({
      flow: z.enum(['convert', 'oneClickBuy']),
      side: orderSideSchema,
      baseAsset: z.string().min(1).max(32),
      quoteAsset: z.string().min(1).max(32),
      qty: decimal,
    })
    .strict(),
  output: otcConvertQuoteAnswer,
  samples: [
    { verdict: 'accept', input: { flow: 'convert', side: 'buy', baseAsset: 'USDC', quoteAsset: 'USDC', qty: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_OTC_DESK_STATUS = defineProcedure({
  ...base,
  name: 'trade.otc.deskStatus',
  kind: 'query',
  path: 'otc.deskStatus',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: { 'trade.convert_disabled': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: otcDeskStatusAnswer,
  samples: [{ verdict: 'accept' }],
});
