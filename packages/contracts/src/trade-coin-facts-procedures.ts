import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decimal } from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const COIN_FACTS_SOURCE_UNSET = 'trade.coin_facts_source_unset' as const;
export const COIN_FACTS_UNAVAILABLE = 'trade.coin_facts_unavailable' as const;

const source = z
  .object({
    name: z.string().min(1),
    url: z.string().url(),
  })
  .strict();

export const coinFactsAnswer = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('known'),
      asset: z.string().min(1),
      name: z.string().min(1),
      symbol: z.string().min(1),
      marketCap: decimal.nullable(),
      circulatingSupply: decimal.nullable(),
      totalSupply: decimal.nullable(),
      maxSupply: decimal.nullable(),
      description: z.string().nullable(),
      updatedAt: z.string().datetime({ offset: true }).nullable(),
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
