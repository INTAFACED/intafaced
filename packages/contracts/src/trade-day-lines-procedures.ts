import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const isoTime = z.string().datetime({ offset: true });
const prices = z.array(z.string().regex(/^\d+(\.\d+)?$/));

/** What one candle of a line holds. Hours where nothing is asked for: every screen that asks nothing counts on them. */
export const DAY_LINE_STEPS = ['1h', '30m'] as const;
export type DayLineStep = (typeof DAY_LINE_STEPS)[number];

/** Candles in one line: the same place in each list is the same candle, oldest first. In a time that has none nobody traded. */
export const dayLineSchema = z
  .object({
    readAt: isoTime,
    openAt: z.array(isoTime),
    open: prices,
    high: prices,
    low: prices,
    close: prices,
    volume: prices,
  })
  .strict();
export type DayLine = z.infer<typeof dayLineSchema>;

/** `kept` is false where the service keeps no lines (TRADE_VENUE_DAY_LINES_PACE_MS is blank): read each market's candles then. */
export const dayLinesAnswer = z.object({ kept: z.boolean(), lines: z.record(z.string(), dayLineSchema) }).strict();
export type DayLines = z.infer<typeof dayLinesAnswer>;

export const TRADE_DAY_LINES = defineProcedure({
  ...base,
  name: 'trade.facts.dayLines',
  kind: 'query',
  path: 'facts.dayLines',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({ every: z.enum(DAY_LINE_STEPS) })
    .strict()
    .optional(),
  output: dayLinesAnswer,
  samples: [{ verdict: 'accept' }, { verdict: 'accept', input: { every: '30m' } }, { verdict: 'refuse', input: { every: '1m' } }],
});
