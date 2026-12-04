import { z } from 'zod';
import { decimal } from '@intafaced/contracts/trade-call-schemas';

const testQuote = z
  .object({
    bid: decimal,
    ask: decimal,
    iv: decimal,
    openInterest: decimal,
    volume: decimal,
    chanceOfProfit: z.object({ buy: decimal, sell: decimal }).strict(),
    /** The contract's delta, signed: a put's is below zero. Optional, so a stack's older figures still boot without one. */
    delta: z
      .string()
      .regex(/^-?(?:0(?:\.\d{1,18})?|1(?:\.0{1,18})?)$/, 'delta is a signed decimal string between -1 and 1')
      .optional(),
  })
  .strict();

/** The illustrative figures of the test stacks' paper option contracts, by symbol. Empty everywhere else. */
export type OptionTestQuotes = ReadonlyMap<string, z.infer<typeof testQuote>>;

/**
 * `TRADE_OPTIONS_TEST_QUOTES`: a JSON object of figures by contract symbol. Blank is none. Refused at boot unless the
 * RAW APP_ENV is exactly dev or test.
 */
export function parseOptionTestQuotes(raw: string, appEnv: string | undefined): OptionTestQuotes {
  if (raw.trim() === '') return new Map();
  if (appEnv !== 'dev' && appEnv !== 'test') {
    throw new Error(`TRADE_OPTIONS_TEST_QUOTES holds TEST figures and is refused outside APP_ENV dev or test (got ${appEnv ?? 'unset'})`);
  }
  return new Map(Object.entries(z.record(z.string(), testQuote).parse(JSON.parse(raw))));
}
