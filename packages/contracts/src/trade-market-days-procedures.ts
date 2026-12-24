import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const isoTime = z.string().datetime({ offset: true });
const price = z.string().regex(/^\d+(\.\d+)?$/);
const pricedAt = z.object({ at: isoTime, price }).strict();

/** What one market did on the UTC days that are over. */
export const marketDaysSchema = z
  .object({
    /** The day the first price in `close` belongs to. */
    firstDay: isoTime,
    /** What it closed at on each day, oldest first. Null: nobody traded that day. */
    close: z.array(price.nullable()),
    /** The first day it traded here. */
    since: isoTime,
    /** The highest price it ever had here, on the days that are over. */
    top: pricedAt,
    /** What it cost seven times 24 hours ago, to the hour. Null while nobody knows. */
    weekAgo: pricedAt.nullable(),
  })
  .strict();
export type MarketDays = z.infer<typeof marketDaysSchema>;

/** `kept` is false where the service keeps none. A market that isn't here hasn't been read yet, and nobody knows its past. */
export const marketDaysAnswer = z.object({ kept: z.boolean(), markets: z.record(z.string(), marketDaysSchema) }).strict();
export type EveryMarketsDays = z.infer<typeof marketDaysAnswer>;

/** The last three months of every market in one answer, the same for everybody. */
export const TRADE_MARKET_DAYS = defineProcedure({
  ...base,
  name: 'trade.facts.marketDays',
  kind: 'query',
  path: 'facts.marketDays',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: marketDaysAnswer,
});
