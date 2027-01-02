import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const BIG_DATES_SOURCE_UNSET = 'trade.big_dates_source_unset' as const;

/** The few dates that move whole markets. `pce` is the inflation figure the Federal Reserve itself aims at, `oil` the weekly count of US stocks. */
export const BIG_DATE_KINDS = ['fed', 'cpi', 'jobs', 'pce', 'ecb', 'oil'] as const;
export type BigDateKind = (typeof BIG_DATE_KINDS)[number];
/** Who publishes them: the Federal Reserve, the US budget office, the Bureau of Economic Analysis, the ECB and the Energy Information Administration. */
export const BIG_DATE_SOURCES = ['fed', 'omb', 'bea', 'ecb', 'eia'] as const;
export type BigDateSource = (typeof BIG_DATE_SOURCES)[number];

const moment = z.iso.datetime();

export const bigDatesAnswer = z
  .object({
    asOf: moment,
    /** The earliest first. */
    dates: z.array(
      z
        .object({
          kind: z.enum(BIG_DATE_KINDS),
          at: moment,
          source: z.enum(BIG_DATE_SOURCES),
          /** It was published for this moment before. Null: it stands where it stood. */
          was: moment.nullable(),
          /** Its publisher doesn't list it any more, and lists no other in its place. */
          gone: z.boolean(),
        })
        .strict(),
    ),
    sources: z.array(
      z
        .object({
          id: z.enum(BIG_DATE_SOURCES),
          name: z.string().min(1),
          url: z.url(),
          /**
           * `read`: it lists these dates as of `readAt`. `late`: it couldn't be read since then. `changed`: it published another schedule, and nobody here has
           * read that one yet.
           */
          state: z.enum(['read', 'late', 'changed']),
          readAt: moment,
          /** It is published once a year, so a date that is moved later doesn't show in it. */
          yearly: z.boolean(),
          /** The last date it lists. After that nobody here knows. */
          until: moment,
        })
        .strict(),
    ),
  })
  .strict();
export type BigDates = z.infer<typeof bigDatesAnswer>;

export const TRADE_BIG_DATES = defineProcedure({
  ...base,
  name: 'trade.facts.bigDates',
  kind: 'query',
  path: 'facts.bigDates',
  access: { caller: 'public' },
  refusals: { [BIG_DATES_SOURCE_UNSET]: 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: bigDatesAnswer,
  samples: [{ verdict: 'accept' }],
});
