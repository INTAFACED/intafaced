import type { TradeReplay } from '@intafaced/contracts/trade-journal-procedures';
import type { Candle } from '../../../data/types';

const STEP_MS: Readonly<Record<string, number>> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

type ReplayMarkKind = 'entry' | 'stop' | 'stop-moved' | 'exit';

export interface ReplayMark {
  readonly kind: ReplayMarkKind;
  readonly price: string;
  readonly bar: number;
}

export interface ReplayPlan {
  readonly bars: readonly Candle[];
  readonly start: number;
  readonly entryIndex: number;
  readonly marks: readonly ReplayMark[];
  readonly exitBar: number;
  readonly arrows: Readonly<Record<'entry' | 'exit', 'up' | 'down'>>;
}

const barOf = (at: number, stepMs: number) => Math.floor(at / stepMs) * stepMs;

export function replayPlan(replay: TradeReplay): ReplayPlan | null {
  if (replay.bars.source === 'none') return null;
  const step = STEP_MS[replay.interval];
  if (step === undefined) return null;
  const bars: Candle[] = replay.bars.candles.map((c) => ({
    t: Date.parse(c.openAt),
    o: c.openPrice,
    h: c.highPrice,
    l: c.lowPrice,
    c: c.closePrice,
    v: c.baseVolume,
    filled: false,
  }));
  const { trade } = replay;
  const entryBar = barOf(Date.parse(trade.openedAt), step);
  const exitBar = barOf(Date.parse(trade.closedAt), step);
  const marks: ReplayMark[] = [{ kind: 'entry', price: trade.entryPrice, bar: entryBar }];
  replay.stops.forEach((s, i) => {
    const bar = Math.max(entryBar, barOf(Date.parse(s.placedAt), step));
    marks.push({ kind: i === 0 ? 'stop' : 'stop-moved', price: s.price, bar });
  });
  marks.push({ kind: 'exit', price: trade.exitPrice, bar: exitBar });
  const arrows = trade.side === 'long' ? ({ entry: 'up', exit: 'down' } as const) : ({ entry: 'down', exit: 'up' } as const);
  return { bars, start: replay.bars.startIndex, entryIndex: replay.bars.entryIndex, marks, exitBar, arrows };
}

export function marksShown(plan: ReplayPlan, last: number): readonly ReplayMark[] {
  return plan.marks.filter((m) => m.bar <= last);
}

export function stopOn(plan: ReplayPlan, bar: number): string | null {
  if (bar > plan.exitBar) return null;
  let price: string | null = null;
  for (const m of plan.marks) if ((m.kind === 'stop' || m.kind === 'stop-moved') && m.bar <= bar) price = m.price;
  return price;
}

export function stopLine(plan: ReplayPlan, drawn: readonly Candle[]): { time: number; value: string }[] {
  return drawn.flatMap((bar) => {
    const price = stopOn(plan, bar.t);
    return price === null ? [] : [{ time: bar.t, value: price }];
  });
}
