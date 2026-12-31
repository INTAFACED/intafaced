import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const isoTime = z.string().datetime({ offset: true });

/** RSI 14 of the last closed hour, over the week of hours our service reads: the number the hourly chart and an alert show for that candle. */
export const hourlyRsiSchema = z.object({ closedAt: isoTime, rsi: z.number().min(0).max(100) }).strict();
export type HourlyRsi = z.infer<typeof hourlyRsiSchema>;

/** A market that isn't here can't be told: it is too young, or its last hour isn't read yet. That is never an RSI of zero. */
export const TRADE_HOURLY_RSI = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.facts.hourlyRsi',
  kind: 'query',
  path: 'facts.hourlyRsi',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({}).strict(),
  /** `kept` is false where the service reads no candles for everybody. */
  output: z.object({ kept: z.boolean(), markets: z.record(z.string(), hourlyRsiSchema) }).strict(),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { symbol: 'BTC-PERP' } },
  ],
});
export type EveryHourlyRsi = z.infer<typeof TRADE_HOURLY_RSI.output>;
