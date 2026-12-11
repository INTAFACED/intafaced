import { z } from 'zod';
import { defineProcedure } from './procedure.js';

/**
 * svc-trade `facts.headlines`: the latest crypto headlines that name one coin, newest first, for the desk's asset panel
 * (its Summary's Recent headlines). svc-trade reads news sites' public RSS feeds and keeps them a few minutes; each
 * headline names its site and links to the article there. A coin no recent headline names gets an empty list, never
 * headlines about something else.
 */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const HEADLINES_SOURCE_UNSET = 'trade.headlines_source_unset' as const;
export const HEADLINES_UNAVAILABLE = 'trade.headlines_unavailable' as const;
/** The most headlines one answer holds. */
export const HEADLINES_MAX = 8;

const site = z.object({ name: z.string().min(1), url: z.string().url() }).strict();

export const headlinesAnswer = z
  .object({
    /** The asset asked for, as the venue names it. */
    asset: z.string().min(1),
    headlines: z
      .array(
        z
          .object({
            title: z.string().min(1),
            /** The article on its own site. */
            url: z.string().url(),
            /** The site that published it. */
            source: z.string().min(1),
            publishedAt: z.string().datetime({ offset: true }),
          })
          .strict(),
      )
      .max(HEADLINES_MAX),
    /** The feeds read, by site, including any that could not be read this time (`unread`). */
    sources: z.array(site.extend({ unread: z.boolean() }).strict()).min(1),
    /** When svc-trade read the feeds (ISO 8601). */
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
      /** The coin's name as the app shows it ("Bitcoin"), matched as a whole word beside the symbol. */
      name: z.string().trim().min(1).max(64).optional(),
    })
    .strict(),
  output: headlinesAnswer,
  samples: [
    { verdict: 'accept', input: { asset: 'BTC', name: 'Bitcoin' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});
