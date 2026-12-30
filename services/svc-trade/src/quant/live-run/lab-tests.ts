import { z } from 'zod';

const ASK_MS = 5_000;

/** Of a test in the lab only what decides whether a run may take it over. Anything else in the answer may change. */
const testSchema = z.object({
  testId: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  strategyId: z.string(),
  trust: z.object({ realCosts: z.boolean().optional() }).nullable(),
  money: z.object({ trades: z.number().int() }).nullable(),
});
const NAMES = ['interval', 'size'] as const;
const INTERVAL_MS = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
/** `notNamed`: what the person never said and the lab filled in for the test. Missing: they named nothing. */
const strategiesSchema = z.object({
  strategies: z.array(
    z.object({
      strategyId: z.string(),
      notNamed: z.array(z.enum(NAMES)).default([...NAMES]),
      strategy: z.looseObject({ coin: z.string(), interval: z.enum(['1m', '5m', '15m', '1h', '4h', '1d']), stopPercent: z.string() }),
    }),
  ),
});

export type NotNamed = (typeof NAMES)[number];
/** What was tested, as far as a run has to be the same. */
export interface Tested {
  readonly coin: string;
  readonly intervalMs: number;
  readonly stopPercent: string;
  readonly notNamed: readonly NotNamed[];
  /** All of it, as the lab tested it. A run keeps this copy and asks the lab with it. */
  readonly strategy: unknown;
}
export type TestStands =
  | { readonly is: 'may_run'; readonly tested: Tested }
  | { readonly is: 'not_theirs' | 'unfinished' | 'without_real_costs' | 'without_trades' | 'unread' };
/** Asks as the person themselves, so the lab only ever answers about a test of theirs. */
export type LabTests = (testId: string, forwarded: Readonly<Record<string, string>>) => Promise<TestStands>;

export function labTests(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): LabTests | null {
  if (baseUrl.trim() === '') return null;
  const base = baseUrl.trim().replace(/\/+$/, '');
  return async (testId, forwarded) => {
    const ask = (path: string) =>
      fetchFn(`${base}${path}`, { headers: { ...forwarded }, redirect: 'error', signal: AbortSignal.timeout(ASK_MS) });
    try {
      const [response, all] = await Promise.all([ask(`/v1/tests/${encodeURIComponent(testId)}`), ask('/v1/strategies')]);
      if (response.status === 404) return { is: 'not_theirs' };
      if (!response.ok || !all.ok) return { is: 'unread' };
      const { state, trust, money, strategyId, testId: answered } = testSchema.parse(await response.json());
      if (answered !== testId) return { is: 'unread' };
      if (state !== 'done') return { is: 'unfinished' };
      // A test that doesn't say so is one that nobody vouches for.
      if (trust?.realCosts !== true) return { is: 'without_real_costs' };
      // It traded nothing, so it says nothing about what the strategy does with money.
      if (!money || money.trades === 0) return { is: 'without_trades' };
      const { strategies } = strategiesSchema.parse(await all.json());
      const found = strategies.find((one) => one.strategyId === strategyId);
      if (!found) return { is: 'unread' };
      const { coin, interval, stopPercent } = found.strategy;
      return {
        is: 'may_run',
        tested: { coin, intervalMs: INTERVAL_MS[interval], stopPercent, notNamed: found.notNamed, strategy: found.strategy },
      };
    } catch {
      return { is: 'unread' };
    }
  };
}
