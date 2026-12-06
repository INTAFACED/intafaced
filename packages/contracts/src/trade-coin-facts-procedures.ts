import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decimal } from './trade-call-schemas.js';

/**
 * A coin's public facts for the desk's asset panel: its market cap, circulating, total and maximum supply
 * and a short description, as a free public coin-data source publishes them, with the source named and when it was read.
 * svc-trade reads the source (`services/svc-trade/src/coin-facts/`), never the browser. A coin the source does not know is
 * `unknown`; a figure the source leaves out is null. Nothing here is a venue's or our own figure.
 */

/** A coin as a market names it: its base asset's ticker (`BTC`, `HYPE`, `kPEPE`). */
const coinSymbol = z.string().regex(/^[A-Za-z0-9]{1,20}$/, 'a coin is its ticker, letters and digits only');

const source = z.object({
  /** The source's own name, shown with the figures. */
  name: z.string().min(1),
  /** The source's page for this coin, or its home page for a coin it does not know. */
  url: z.string().url(),
  /** When svc-trade read the source (ISO 8601). */
  readAt: z.string().datetime(),
});

export const coinFactsAnswer = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('known'),
      asset: z.string().min(1),
      /** The coin's name at the source. */
      name: z.string().min(1),
      /** The source's own description, plain text, or null when it publishes none. */
      description: z.string().nullable(),
      /** In US dollars; null when the source publishes none. */
      marketCapUsd: decimal.nullable(),
      circulatingSupply: decimal.nullable(),
      totalSupply: decimal.nullable(),
      /** Null for a coin with no cap on its supply, or one whose cap the source does not publish. */
      maxSupply: decimal.nullable(),
      /** When the source last updated its figures for the coin (ISO 8601), or null when it does not say. */
      updatedAt: z.string().datetime().nullable(),
      source,
    })
    .strict(),
  z.object({ status: z.literal('unknown'), asset: z.string().min(1), source }).strict(),
]);
export type CoinFacts = z.infer<typeof coinFactsAnswer>;

export const TRADE_COIN_FACTS = defineProcedure({
  name: 'trade.coins.facts',
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  kind: 'query',
  path: 'coins.facts',
  access: { caller: 'public' },
  refusals: {
    /** The source did not answer, or answered with something that is not its published shape. */
    'trade.coin_facts_unread': 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ asset: coinSymbol }).strict(),
  output: coinFactsAnswer,
  samples: [
    { verdict: 'accept', input: { asset: 'BTC' } },
    { verdict: 'refuse', input: { asset: 'BTC/USDT' } },
    { verdict: 'refuse', input: {} },
  ],
});
