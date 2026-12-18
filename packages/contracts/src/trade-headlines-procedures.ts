import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const HEADLINES_SOURCE_UNSET = 'trade.headlines_source_unset' as const;
export const HEADLINES_UNAVAILABLE = 'trade.headlines_unavailable' as const;
export const HEADLINES_MAX = 8;

const site = z.object({ name: z.string().min(1), url: z.string().url() }).strict();

export const headlinesAnswer = z
  .object({
    asset: z.string().min(1),
    headlines: z
      .array(
        z
          .object({
            title: z.string().min(1),
            url: z.string().url(),
            source: z.string().min(1),
            publishedAt: z.string().datetime({ offset: true }),
          })
          .strict(),
      )
      .max(HEADLINES_MAX),
    sources: z.array(site.extend({ unread: z.boolean() }).strict()).min(1),
    readAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const TRADE_HEADLINES = defineProcedure({
  ...base,
  name: 'trade.facts.headlines',
  kind: 'query',
  path: 'facts.headlines',
  access: { caller: 'public' },
  refusals: {
    [HEADLINES_SOURCE_UNSET]: 'PRECONDITION_FAILED',
    [HEADLINES_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  },
  input: z
    .object({
      asset: z.string().trim().min(1).max(32),
      name: z.string().trim().min(1).max(64).optional(),
    })
    .strict(),
  output: headlinesAnswer,
  samples: [
    { verdict: 'accept', input: { asset: 'BTC', name: 'Bitcoin' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});
