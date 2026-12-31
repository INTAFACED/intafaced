import { z } from 'zod';
import type { AssistantReview } from '@intafaced/contracts/identity-assistant-procedures';
import { div, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';

const ASK_MS = 5_000;
const HUNDRED = parseAmount('100');
const figure = z.string().regex(/^\d+(\.\d+)?$/);

/** Of a test in the lab only what decides whether a run may take it over. Anything else in the answer may change. */
const testSchema = z.object({
  ideaId: z.string().optional(),
  testId: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  strategyId: z.string(),
  trust: z.object({ realCosts: z.boolean().optional(), verdict: z.string().default('not_known'), says: z.string().default('') }).nullable(),
  /** `mainnet`: prices of the real market. Whatever else it says, or nothing, the prices were made up or nobody knows. */
  data: z.object({ network: z.string().optional() }).optional(),
  money: z.object({ trades: z.number().int(), start: figure }).nullable(),
});
const summary = z.object({
  tests: z
    .array(
      z.object({
        testId: z.string(),
        strategyId: z.string(),
        kind: z.enum(['try', 'final']),
        state: z.string(),
        verdict: z.string().nullable(),
      }),
    )
    .max(499),
});
const NAMES = ['interval', 'size'] as const;
const INTERVAL_MS = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
/** `notNamed`: what the person never said and the lab filled in for the test. Missing: they named nothing. */
const strategiesSchema = z.object({
  strategies: z.array(
    z.object({
      strategyId: z.string(),
      notNamed: z.array(z.enum(NAMES)).default([...NAMES]),
      strategy: z.looseObject({
        coin: z.string(),
        interval: z.enum(['1m', '5m', '15m', '1h', '4h', '1d']),
        stopPercent: z.string(),
        size: z.union([z.object({ usd: figure }), z.object({ percentOfMoney: figure })]),
        takeProfitPercent: z.string().optional(),
      }),
    }),
  ),
});

export type NotNamed = (typeof NAMES)[number];
/** What was tested, as far as a run has to be the same. */
export interface Tested {
  readonly coin: string;
  readonly intervalMs: number;
  readonly stopPercent: string;
  /** Null: it had no target. */
  readonly takeProfitPercent: string | null;
  /** The money it began with, and what its first trade was worth in dollars. */
  readonly money: Amount;
  readonly orderValue: Amount;
  /** What the lab says about how far to trust it, by its name and in the lab's own words. */
  readonly verdict: string;
  readonly says: string;
  readonly notNamed: readonly NotNamed[];
  /** All of it, as the lab tested it. A run keeps this copy and asks the lab with it. */
  readonly strategy: unknown;
}
export type TestStands =
  | { readonly is: 'may_run'; readonly tested: Tested }
  | { readonly is: 'not_theirs' | 'unfinished' | 'without_real_costs' | 'without_trades' | 'broken' | 'made_up_prices' | 'unread' };
/** Asks as the person themselves, so the lab only ever answers about a test of theirs. */
export type LabTests = (
  testId: string,
  forwarded: Readonly<Record<string, string>>,
  checks?: AssistantReview['checks'],
) => Promise<TestStands>;

export function labTests(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): LabTests | null {
  if (baseUrl.trim() === '') return null;
  const base = baseUrl.trim().replace(/\/+$/, '');
  return async (testId, forwarded, checks) => {
    const ask = (path: string) =>
      fetchFn(`${base}${path}`, { headers: { ...forwarded }, redirect: 'error', signal: AbortSignal.timeout(ASK_MS) });
    try {
      const [response, all] = await Promise.all([ask(`/v1/tests/${encodeURIComponent(testId)}`), ask('/v1/strategies')]);
      if (response.status === 404) return { is: 'not_theirs' };
      if (!response.ok || !all.ok) return { is: 'unread' };
      const { state, trust, data, money, strategyId, ideaId, testId: answered } = testSchema.parse(await response.json());
      if (answered !== testId) return { is: 'unread' };
      if (state !== 'done') return { is: 'unfinished' };
      // A test that doesn't say so is one that nobody vouches for.
      if (trust?.realCosts !== true) return { is: 'without_real_costs' };
      // It knew what came later, or gave another result the second time.
      if (trust.verdict === 'broken') return { is: 'broken' };
      if (data?.network !== 'mainnet') return { is: 'made_up_prices' };
      // It traded nothing, so it says nothing about what the strategy does with money.
      if (!money || money.trades === 0) return { is: 'without_trades' };
      if (checks) {
        // The final days can open and the Lab verdict can change while the wallet is still open.
        if (!ideaId || checks[0]?.verdict !== trust.verdict) return { is: 'unread' };
        const list = await ask('/v1/ideas/' + encodeURIComponent(ideaId) + '/tests');
        if (!list.ok) return { is: 'unread' };
        const { tests } = summary.parse(await list.json());
        const latest = [tests.find((t) => t.kind === 'try' && t.strategyId === strategyId), tests.find((t) => t.kind === 'final')];
        if (
          latest.some((t, i) =>
            t
              ? t.state !== 'done' || t.testId !== checks[i]?.testId || t.strategyId !== strategyId || t.verdict !== checks[i]?.verdict
              : !!checks[i],
          )
        )
          return { is: 'unread' };
      }
      const { strategies } = strategiesSchema.parse(await all.json());
      const found = strategies.find((one) => one.strategyId === strategyId);
      if (!found) return { is: 'unread' };
      const { coin, interval, stopPercent, size, takeProfitPercent = null } = found.strategy;
      const start = parseAmount(money.start);
      const orderValue = 'usd' in size ? parseAmount(size.usd) : div(mul(start, parseAmount(size.percentOfMoney)), HUNDRED, 'half-up');
      return {
        is: 'may_run',
        tested: {
          coin,
          intervalMs: INTERVAL_MS[interval],
          stopPercent,
          takeProfitPercent,
          money: start,
          orderValue,
          verdict: trust.verdict,
          says: trust.says,
          notNamed: found.notNamed,
          strategy: found.strategy,
        },
      };
    } catch {
      return { is: 'unread' };
    }
  };
}
