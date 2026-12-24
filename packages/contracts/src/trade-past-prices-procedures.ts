import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const isoTime = z.string().datetime({ offset: true });
/** Prices with a space between, oldest first. One text for each list: thousands of short ones cost everybody on the way much more. */
const prices = z.string().regex(/^(?:\d+(?:\.\d+)?(?: \d+(?:\.\d+)?)*)?$/);

/** The candles of one market. The same place in each list is the same candle. */
export const pastPricesSchema = z
  .object({
    /** When the oldest one opened. */
    from: isoTime,
    /** How many candle lengths after `from` each one opened. A time in which nobody traded has none. */
    at: z.string().regex(/^(?:\d+(?: \d+)*)?$/),
    open: prices,
    high: prices,
    low: prices,
    close: prices,
  })
  .strict();
export type PastPrices = z.infer<typeof pastPricesSchema>;

/** How long one candle is: what the app counts the past with. */
export const PAST_STEPS = ['15m', '30m', '2h', '1d'] as const;
/** As many markets as one question may name. */
export const MOST_PAST_MARKETS = 40;
const symbol = z
  .string()
  .max(64)
  .regex(/^[A-Za-z0-9:/_-]+$/);

/** A market that isn't in the answer isn't listed, or can't be read right now: its own candles say why. */
export const TRADE_PAST_PRICES = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.facts.pastPrices',
  kind: 'query',
  path: 'facts.pastPrices',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: { 'trade.user_venue_off': 'SERVICE_UNAVAILABLE' },
  input: z
    .object({
      symbols: z.array(symbol).min(1).max(MOST_PAST_MARKETS),
      every: z.enum(PAST_STEPS),
      count: z.number().int().min(1).max(500),
    })
    .strict(),
  output: z.object({ asOf: isoTime, markets: z.record(z.string(), pastPricesSchema) }).strict(),
  samples: [
    { verdict: 'accept', input: { symbols: ['BTC-USDC', 'ETH-PERP'], every: '15m', count: 372 } },
    { verdict: 'refuse', input: { symbols: [], every: '15m', count: 372 } },
    { verdict: 'refuse', input: { symbols: ['BTC-USDC'], every: '15m', count: 5_000 } },
  ],
});
