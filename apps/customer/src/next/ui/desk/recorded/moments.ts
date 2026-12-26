/**
 * The recorded hour at each moment of its ten minutes, as the desk needs it. The run says what the account held and what every market was at; here is
 * only that said in the shape of a session, so that the same desk stands on it. No figure is worked out that the run doesn't have. No React.
 */
import { add, cmp, max, min, sub } from '../../../base/dec.ts';
import type { Dec, Fill, MarketId } from '../../../plug.ts';
import type {
  ReplayCandle,
  ReplayDecision,
  ReplayEvent,
  ReplayFrame,
  ReplayFutureOutcome,
  ReplayOrder,
  ReplayRunResult,
  ReplayScenarioPublic,
} from '../../../plug/replay.ts';

const MINUTE = 60_000;

/** Whether the desk has a place for all that this decision leaves open. Anything else is told by the page of the outcome. */
export function shows(s: ReplayScenarioPublic, d: ReplayDecision): boolean {
  if (s.orders.length) return false;
  if (d === null || d.kind === 'flip' || d.kind === 'close_all') return true;
  if (d.kind === 'close') return d.orderType === 'market' && !d.stopAction && !d.targetAction;
  if (d.kind === 'open') return d.orderType === 'market' && d.stopPrice === null && d.targetPrice === null;
  return d.kind === 'protect' && d.stopAction === 'set' && d.stopPrice !== null && d.targetAction !== 'set';
}
/**
 * What lies beside the trades. A trade with a margin of its own took that much out of the account, and what it makes stays in it; what the others make
 * belongs to all of it, less what they need.
 */
export function freeOf(f: Pick<ReplayFrame, 'cash' | 'positions'>): Dec {
  const shared = f.positions.filter((p) => p.marginMode !== 'isolated');
  if (!shared.length) return f.cash;
  return max(
    '0',
    shared.reduce((sum, p) => sub(add(sum, p.unrealisedPnl), p.margin), f.cash),
  );
}
const usedOf = (f: Pick<ReplayFrame, 'positions'>): Dec => f.positions.reduce((sum, p) => add(sum, p.margin), '0');
/** Whether the desk can play this run: at each of its moments it says what every market was at, and the first of them adds up to what the hour itself says. */
export function plays(s: ReplayScenarioPublic, run: ReplayRunResult): boolean {
  const adds = (f: Pick<ReplayFrame, 'cash' | 'positions'>): boolean => cmp(freeOf(f), s.free) === 0 && cmp(usedOf(f), s.marginUsed) === 0,
    same = (o: ReplayFutureOutcome): boolean =>
      o.refused === null && o.frames.length === run.stepMarks.length && o.frames.every((f, i) => f.atMs === run.stepMarks[i]!.atMs);
  return (
    run.stepMarks.length > 1 &&
    same(run.baseline) &&
    same(run.changed) &&
    adds({ cash: s.startCash, positions: s.positions }) &&
    run.stepMarks.every((one) => s.markets.every((m) => one.marks.some((x) => x.symbol === m.symbol)))
  );
}

/** What somebody chose is the one that stands on the desk. Whoever chose nothing sees nothing change, and closing is what it is held against. */
export const chosenOf = (run: ReplayRunResult, decision: ReplayDecision): ReplayFutureOutcome => (decision ? run.changed : run.baseline);
export const otherOf = (run: ReplayRunResult, decision: ReplayDecision): ReplayFutureOutcome => (decision ? run.baseline : run.changed);

/** A stop that was set stands among the orders until it has sold. */
function stands(s: ReplayScenarioPublic, future: ReplayFutureOutcome, decision: ReplayDecision, at: number): readonly ReplayOrder[] {
  if (decision?.kind !== 'protect' || decision.stopAction !== 'set' || decision.stopPrice === null) return s.orders;
  const p = future.frames[at]!.positions.find((x) => x.symbol === decision.symbol);
  if (!p || future.frames.slice(0, at + 1).some((f) => f.events.some((e) => e.what === 'stop' && e.symbol === p.symbol))) return s.orders;
  return [
    ...s.orders,
    {
      id: 'chosen-stop',
      symbol: p.symbol,
      side: p.side === 'long' ? 'sell' : 'buy',
      kind: 'stop',
      price: decision.stopPrice,
      triggerPrice: decision.stopPrice,
      size: p.size,
      reduceOnly: true,
    },
  ];
}

/** The session as it stands at the moment `at` of the run. */
export function momentOf(
  s: ReplayScenarioPublic,
  run: ReplayRunResult,
  future: ReplayFutureOutcome,
  decision: ReplayDecision,
  at: number,
): ReplayScenarioPublic {
  const f = future.frames[at]!,
    marks = new Map(run.stepMarks[at]!.marks.map((m) => [m.symbol, m.markPrice]));
  return {
    ...s,
    // Everything that began before this moment has been seen.
    startMs: f.atMs + 1,
    leadCandles: s.leadCandles.map((c) => ({ ...c, candles: [...c.candles, ...cameOf(run, c.symbol, at)] })),
    markets: s.markets.map((m) => {
      const mark = marks.get(m.symbol) ?? m.markPrice,
        by = sub(mark, m.markPrice);
      return { ...m, markPrice: mark, bid: add(m.bid, by), ask: add(m.ask, by) };
    }),
    startEquity: f.equity,
    startCash: f.cash,
    free: freeOf(f),
    marginUsed: usedOf(f),
    openProfit: f.openProfit,
    positions: f.positions,
    orders: stands(s, future, decision, at),
  };
}

/** The candles of the minutes that have been seen: the last one as far as it has come. How much was traded is known only once it is over. */
export function cameOf(run: ReplayRunResult, market: MarketId, at: number): readonly ReplayCandle[] {
  const now = run.stepMarks[at]!.atMs,
    whole = run.revealedCandles.find((c) => c.symbol === market)?.candles ?? [];
  return whole
    .filter((c) => c.openMs <= now)
    .map((c) => {
      const steps = run.stepMarks.filter((x) => x.atMs >= c.openMs && x.atMs < c.openMs + MINUTE),
        seen = steps.filter((x) => x.atMs <= now).map((x) => x.marks.find((m) => m.symbol === market)!.markPrice);
      return seen.length === steps.length || !seen.length
        ? c
        : {
            openMs: c.openMs,
            openPrice: seen[0]!,
            highPrice: seen.reduce(max),
            lowPrice: seen.reduce(min),
            closePrice: seen.at(-1)!,
            baseVolume: '0',
          };
    });
}

const FILLS: ReadonlySet<ReplayEvent['what']> = new Set(['fill', 'stop', 'target', 'liquidation']);
/** What was bought and sold until then, the newest first. */
export function fillsOf(future: ReplayFutureOutcome, at: number): readonly Fill[] {
  return future.frames
    .slice(0, at + 1)
    .flatMap((f, i) =>
      f.events.flatMap((e, k) =>
        FILLS.has(e.what) && e.side && e.size !== null && e.price !== null
          ? [
              {
                id: `${i}:${k}`,
                market: e.symbol,
                side: e.side,
                size: e.size,
                price: e.price,
                fee: e.fee,
                profit: e.realisedPnl,
                at: e.atMs,
              },
            ]
          : [],
      ),
    )
    .reverse();
}

/** How near the price has come to the one that ends the position, and whether that was reached. */
export function nearest(future: ReplayFutureOutcome): { readonly left: string; readonly atMs: number } | null {
  let best: { left: string; atMs: number } | null = null;
  for (const f of future.frames)
    for (const p of f.positions) {
      if (p.liquidationPrice === null) continue;
      const left = p.side === 'long' ? sub(p.markPrice, p.liquidationPrice) : sub(p.liquidationPrice, p.markPrice);
      if (!best || cmp(left, best.left) < 0) best = { left, atMs: f.atMs };
    }
  return best;
}
export const endedOf = (future: ReplayFutureOutcome): ReplayEvent | null =>
  future.frames
    .flatMap((f) => f.events)
    .filter((e) => e.what === 'liquidation')
    .at(-1) ?? null;
