import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const isoTime = z.string().datetime({ offset: true });

/** How the contracts open in one market changed since a moment, as our service noted them. */
export const openInterestChangeSchema = z
  .object({
    /** What it really counts from. Later than asked for where nothing older was noted. */
    from: isoTime,
    /** "0.0125": 1.25% more contracts are open than then. Of the contracts themselves, so a price that moved is no change. */
    change: z.string().regex(/^-?\d+(?:\.\d+)?$/),
    /** The mark price at that moment. */
    mark: z.string().regex(/^\d+(?:\.\d+)?$/),
  })
  .strict();
export type OpenInterestChange = z.infer<typeof openInterestChangeSchema>;

/** Our service keeps eight days of it. */
export const MOST_INTEREST_HOURS = 192;
const hours = z.number().int().min(1).max(MOST_INTEREST_HOURS);

/** A market that isn't in a span can't be told: it wasn't noted then, or its prices are away right now. That is never a change of zero. */
export const TRADE_OPEN_INTEREST = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.facts.openInterest',
  kind: 'query',
  path: 'facts.openInterest',
  access: { caller: 'public' },
  refusals: {},
  /** How many hours back each span counts from. */
  input: z.object({ hours: z.array(hours).min(1).max(3) }).strict(),
  output: z
    .object({
      /** False: this exchange notes none, so there is nothing to wait for. */
      kept: z.boolean(),
      asOf: isoTime.nullable(),
      spans: z.array(z.object({ hours, markets: z.record(z.string(), openInterestChangeSchema) }).strict()),
    })
    .strict(),
  samples: [
    { verdict: 'accept', input: { hours: [1, 4, 24] } },
    { verdict: 'refuse', input: { hours: [] } },
    { verdict: 'refuse', input: { hours: [200] } },
  ],
});
