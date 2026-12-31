import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { assistantResult, type AssistantReview, type AssistantResult } from '@intafaced/contracts/identity-assistant-procedures';

const checked = z.object({
  state: z.literal('done'),
  ideaId: z.uuid().optional(),
  testId: z.uuid(),
  strategyId: z.string(),
  kind: z.enum(['try', 'final']),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  money: z.object({ start: z.string(), net: z.string(), deepestFallPercent: z.string(), trades: z.number() }),
  data: z.object({ network: z.literal('mainnet') }),
  trust: z.object({ verdict: z.string(), realCosts: z.boolean() }),
});
const list = z.object({ strategies: z.array(z.object({ strategyId: z.string(), strategy: z.unknown() })) });
type Idea = AssistantReview['idea'];
function matches(value: unknown, p: Idea) {
  const strategy = z.object({ name: z.string() }).catchall(z.unknown()).safeParse(value);
  if (!strategy.success) return false;
  const average = (n: number) => ({ fn: p.rule === 'ema_cross' ? 'ema' : 'sma', args: [{ price: 'close' }, { num: String(n) }] });
  const args = [average(p.fast), average(p.slow)];
  const expected = {
    format: 'strategy-lab/1',
    name: strategy.data.name,
    coin: p.market,
    interval: p.interval,
    size: { usd: p.order },
    stopPercent: p.stopPercent,
    signal:
      p.rule === 'sma_above_hold'
        ? { kind: 'rules', inputs: [], lines: [], enterLong: { op: '>', a: args[0], b: args[1] } }
        : { kind: 'rules', inputs: [], lines: [], enterLong: { fn: 'crossover', args }, exitLong: { fn: 'crossunder', args } },
  };
  return isDeepStrictEqual(expected, strategy.data);
}
/** The owner asks Lab to share one result. No names, prose, other tests or credentials ever go to the connector. */
type Request = { base: string | undefined; headers: Record<string, string>; testId: string; idea: Idea; now?: number };
const DAY = 86400000;
const history = z.object({
  tests: z.array(
    z.object({ testId: z.uuid(), kind: z.enum(['try', 'final']), strategyId: z.string(), state: z.string(), startedAt: z.iso.datetime() }),
  ),
});
async function verified({ base, headers, testId, idea, now = Date.now() }: Request, send = fetch) {
  if (!base || !Object.keys(headers).length) return null;
  try {
    const ask = async (path: string) => {
      const r = await send(new URL(path, base), { headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error('Lab unavailable');
      return r.json();
    };
    const [one, all] = await Promise.all([ask('/v1/tests/' + encodeURIComponent(testId)), ask('/v1/strategies')]);
    const t = checked.parse(one);
    const strategy = list.parse(all).strategies.find((s) => s.strategyId === t.strategyId);
    if (t.testId !== testId || t.money.start !== idea.money || !matches(strategy?.strategy, idea)) return null;
    if (Date.parse(t.to) - Date.parse(t.from) !== (idea.days === 2 ? 1 : t.kind === 'try' ? 63 : 27) * 86_400_000) return null;
    if (!t.trust.realCosts || t.money.trades < 1 || t.trust.verdict === 'broken') return null;
    // Test periods end on complete UTC days. Lab may still be waiting for yesterday's last candle.
    const end = Date.parse(t.to) + (t.kind === 'try' ? (idea.days === 2 ? 1 : 27) * DAY : 0);
    const today = Math.floor(now / DAY) * DAY;
    if (end % DAY !== 0 || end > today || end < today - DAY) return null;
    let finalId: string | undefined;
    // Lab reuses the same immutable test for the same terms, even after a new pairing.
    if (t.ideaId) {
      const rows = history.parse(await ask('/v1/ideas/' + encodeURIComponent(t.ideaId) + '/tests')).tests;
      const latest = rows.find((r) => r.kind === t.kind && r.strategyId === t.strategyId);
      if (
        !latest ||
        latest.testId !== testId ||
        latest.strategyId !== t.strategyId ||
        latest.state !== 'done' ||
        Date.parse(latest.startedAt) > now + 5000
      )
        return null;
      if (rows.length >= 500) return null;
      finalId = rows.find((r) => r.kind === 'final')?.testId;
    }
    return {
      finalId,
      ideaId: t.ideaId,
      strategyId: t.strategyId,
      result: assistantResult.parse({
        testId,
        kind: t.kind,
        from: t.from,
        to: t.to,
        net: t.money.net,
        fallPercent: t.money.deepestFallPercent,
        trades: t.money.trades,
        realCosts: t.trust.realCosts,
        verdict: t.trust.verdict,
      }),
    };
  } catch {
    return null;
  }
}

export async function readResult(input: Request, send = fetch): Promise<AssistantResult | null> {
  return (await verified(input, send))?.result ?? null;
}
/** Look for the final check in Lab itself. A person need not share either result with the connector. */
export async function readChecks(input: Request, send = fetch): Promise<AssistantResult[] | null> {
  const first = await verified(input, send);
  if (!first?.ideaId || first.result.kind !== 'try') return null;
  if (!first.finalId) return [first.result];
  const final = await verified({ ...input, testId: first.finalId }, send);
  if (
    !final ||
    final.result.kind !== 'final' ||
    final.strategyId !== first.strategyId ||
    final.ideaId !== first.ideaId ||
    first.result.to !== final.result.from
  )
    return null;
  return [first.result, final.result];
}
