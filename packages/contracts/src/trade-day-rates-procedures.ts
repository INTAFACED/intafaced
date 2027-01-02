import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const DAY_RATES_SOURCE_UNSET = 'trade.day_rates_source_unset' as const;
export const DAY_RATES_UNAVAILABLE = 'trade.day_rates_unavailable' as const;

/** The currencies for which the European Central Bank publishes a rate every working day, the euro itself and the dollar. */
export const DAY_RATE_CURRENCIES = [
  'USD',
  'EUR',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'ISK',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'ZAR',
] as const;
export type DayRateCurrency = (typeof DAY_RATE_CURRENCIES)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rate = z.string().regex(/^\d+(\.\d+)?$/);

export const dayRatesAnswer = z
  .object({
    currency: z.enum(DAY_RATE_CURRENCIES),
    year: z.number().int(),
    source: z.object({ name: z.string().min(1), url: z.string().url() }).strict(),
    /**
     * As they were published, oldest first: what one euro was worth in dollars and in this currency. Weekends and holidays have none. It begins a few days
     * before the year, so that the first days of January find the last rate before them.
     */
    days: z.array(z.object({ day, usd: rate, own: rate }).strict()),
  })
  .strict();
export type DayRates = z.infer<typeof dayRatesAnswer>;

export const TRADE_DAY_RATES = defineProcedure({
  ...base,
  name: 'trade.facts.dayRates',
  kind: 'query',
  path: 'facts.dayRates',
  access: { caller: 'public' },
  refusals: {
    [DAY_RATES_SOURCE_UNSET]: 'PRECONDITION_FAILED',
    [DAY_RATES_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ currency: z.enum(DAY_RATE_CURRENCIES), year: z.number().int().min(2009).max(2100) }).strict(),
  output: dayRatesAnswer,
  samples: [
    { verdict: 'accept', input: { currency: 'EUR', year: 2026 } },
    { verdict: 'refuse', input: { currency: 'XXX', year: 2026 } },
    { verdict: 'refuse', input: { currency: 'EUR', year: 1890 } },
  ],
});
