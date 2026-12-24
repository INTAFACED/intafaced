import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const refuse = (map: Record<string, 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const at = z.iso.datetime();
/** Made up by our server and says nothing about the person or the trade. */
const code = z.string().regex(/^p[A-Za-z0-9_-]{22}$/);
const side = z.enum(['long', 'short']);

/** One trade of an account on a practice exchange, worked out by our server. It holds nothing else about whose it is. */
export const sharedTradeSchema = z.strictObject({
  market: z.string(),
  side,
  openedAt: at,
  closedAt: at.nullable(),
  size: decimal,
  entry: decimal,
  exit: decimal.nullable(),
  result: decimal.nullable(),
  afterFees: z.boolean(),
  since: z.strictObject({ added: decimal.nullable(), closed: decimal.nullable(), at }).nullable(),
  stop: z.strictObject({ price: decimal, part: z.strictObject({ covers: decimal, of: decimal }).nullable(), late: z.boolean() }).nullable(),
  target: decimal.nullable(),
});

const COMMON = { 'trade.user_venue_off': 'SERVICE_UNAVAILABLE', 'trade.shared_trade_unread': 'SERVICE_UNAVAILABLE' } as const;
const OWNER = '0x1111111111111111111111111111111111111111';
const CODE = 'pAAAAAAAAAAAAAAAAAAAAAA';

export const SHARED_TRADE_SHARE = defineProcedure({
  ...base,
  name: 'trade.sharedTrades.share',
  kind: 'mutation',
  path: 'sharedTrades.share',
  access: { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' },
  refusals: refuse({ ...COMMON, 'trade.venue_request_invalid': 'BAD_REQUEST', 'trade.shared_trade_not_own': 'FORBIDDEN' }),
  /** `openedAt` null: whichever is open now. `closedAt` null: it is still open. */
  input: z.object({ owner: z.string().max(64), market: z.string().min(1).max(64), side, openedAt: at.nullable(), closedAt: at.nullable() }),
  /** Null: the exchange's record doesn't hold its opening. The same trade in the same state always gets the same code. */
  output: z.object({ code: code.nullable() }),
  samples: [
    { verdict: 'accept', input: { owner: OWNER, market: 'BTC-PERP', side: 'long', openedAt: null, closedAt: null } },
    { verdict: 'refuse', input: { owner: OWNER, market: 'BTC-PERP', side: 'buy', openedAt: null, closedAt: null } },
    { verdict: 'refuse', input: {} },
  ],
});

export const SHARED_TRADE_READ = defineProcedure({
  ...base,
  name: 'trade.sharedTrades.read',
  kind: 'query',
  path: 'sharedTrades.read',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: refuse({ ...COMMON }),
  input: z.object({ code }),
  output: z.discriminatedUnion('is', [
    /** `own`: the reader shared it. `gotOut`: it was open when it was shared and isn't any more. */
    z.strictObject({ is: z.literal('trade'), trade: sharedTradeSchema, own: z.boolean(), gotOut: z.boolean() }),
    /** `elsewhere`: it was made on another exchange than the one trades go to now. */
    z.strictObject({ is: z.enum(['not_on_record', 'elsewhere', 'unread']) }),
  ]),
  samples: [
    { verdict: 'accept', input: { code: CODE } },
    { verdict: 'refuse', input: { code: `${CODE}A` } },
    { verdict: 'refuse', input: {} },
  ],
});
