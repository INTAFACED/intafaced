import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decimal } from './trade-call-schemas.js';

/**
 * svc-trade `facts.coin`: a coin's market cap, supply and description for the desk's asset panel (its Fundamentals tab),
 * read by svc-trade from a public coin-data source and kept a few minutes. Every figure names the source and when it was
 * read; a coin the source does not cover answers `unknown`, never a guess. The figures are the source's, not ours.
 */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const COIN_FACTS_SOURCE_UNSET = 'trade.coin_facts_source_unset' as const;
export const COIN_FACTS_UNAVAILABLE = 'trade.coin_facts_unavailable' as const;

const source = z
  .object({
    /** The source's own name, shown beside the figures. */
    name: z.string().min(1),
    /** The source's page for this coin, or its home page when the coin is unknown. */
    url: z.string().url(),
  })
  .strict();

export const coinFactsAnswer = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('known'),
      /** The asset asked for, as the venue names it. */
      asset: z.string().min(1),
      /** The coin the source matched, by its own name and symbol, so a reader sees which coin the figures are for. */
      name: z.string().min(1),
      symbol: z.string().min(1),
      /** In US dollars. */
      marketCap: decimal.nullable(),
      circulatingSupply: decimal.nullable(),
      totalSupply: decimal.nullable(),
      /** Null: the coin has no maximum supply, or the source publishes none. */
      maxSupply: decimal.nullable(),
      /** Plain text, no markup; null when the source has none. */
      description: z.string().nullable(),
      /** When the source last updated these figures (ISO 8601). */
      updatedAt: z.string().datetime({ offset: true }).nullable(),
      /** When svc-trade read them (ISO 8601). */
      readAt: z.string().datetime({ offset: true }),
      source,
    })
    .strict(),
  z
    .object({
      status: z.literal('unknown'),
      asset: z.string().min(1),
      readAt: z.string().datetime({ offset: true }),
      source,
    })
    .strict(),
]);

export const TRADE_COIN_FACTS = defineProcedure({
  ...base,
  name: 'trade.facts.coin',
  kind: 'query',
  path: 'facts.coin',
  access: { caller: 'public' },
  refusals: {
    [COIN_FACTS_SOURCE_UNSET]: 'PRECONDITION_FAILED',
    [COIN_FACTS_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ asset: z.string().trim().min(1).max(32) }).strict(),
  output: coinFactsAnswer,
  samples: [
    { verdict: 'accept', input: { asset: 'BTC' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});
