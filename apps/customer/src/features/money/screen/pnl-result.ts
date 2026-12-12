import { dec, decOrNull, ratio, sumOf, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import type { LinePoint, RangeAsk } from './pnl-time-model';

export interface ValuePoint {
  readonly at: string;
  readonly value: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type VenueRange = 'day' | 'week' | 'month' | 'all';
export function venueRangeFor(ask: RangeAsk, from: string | null, now: number): VenueRange {
  if (from === null || (ask.kind === 'preset' && ask.range === 'all')) return 'all';
  const back = now - Date.parse(from);
  return back <= DAY + HOUR ? 'day' : back <= 7 * DAY + HOUR ? 'week' : back <= 30 * DAY + HOUR ? 'month' : 'all';
}

type Known = { at: number; usd: Scaled | null };
const before = (points: readonly Known[], at: number): Known | null => {
  let found: Known | null = null;
  for (const point of points) {
    if (point.at > at) break;
    found = point;
  }
  return found;
};

export interface ResultLine {
  readonly points: LinePoint[];
  readonly usd: Decimal | null;
}

export function resultLine({
  from,
  to,
  coins,
  perps,
}: {
  from: string | null;
  to: string | null;
  coins: readonly LinePoint[] | null;
  perps: readonly ValuePoint[] | null;
}): ResultLine {
  const tax: Known[] = (coins ?? []).map((p) => ({ at: Date.parse(p.at), usd: dec(p.usd) }));
  const venue: Known[] = (perps ?? []).map((p) => ({ at: Date.parse(p.at), usd: dec(p.value) }));
  const ends = [tax[0], venue[0]].flatMap((p) => (p ? [p.at] : []));
  if (ends.length === 0) return { points: [], usd: null };
  const start = from === null ? Math.min(...ends) : Date.parse(from);
  const end = to === null ? Infinity : Date.parse(to);
  const times = [...new Set([start, ...tax.map((p) => p.at), ...venue.map((p) => p.at)])]
    .filter((at) => at >= start && at <= end)
    .sort((a, b) => a - b);
  if (to !== null && times.at(-1)! < end && end <= Date.now()) times.push(end);
  const change = (line: readonly Known[]) => {
    const first = before(line, start) ?? line[0];
    return (at: number): Scaled | null => {
      if (first === undefined) return 0n;
      const now = before(line, at) ?? first;
      return now.usd === null || first.usd === null ? null : now.usd - first.usd;
    };
  };
  const taxAt = change(tax);
  const venueAt = change(venue);
  const points = times.map((at) => {
    const a = taxAt(at);
    const b = venueAt(at);
    return { at: new Date(at).toISOString(), usd: a === null || b === null ? null : decOrNull(a + b) };
  });
  return { points, usd: points.at(-1)?.usd ?? null };
}

export function shareOfMoney(result: Decimal | null, worth: Decimal | null): Decimal | null {
  const made = dec(result);
  const now = dec(worth);
  if (made === null || now === null) return null;
  const then = now - made;
  return then <= 0n ? null : decOrNull(ratio(made, then));
}

export interface TradingBridge {
  readonly opening: Decimal;
  readonly deposits: Decimal | null;
  readonly withdrawals: Decimal | null;
  readonly other: Decimal;
  readonly trades: Decimal;
  readonly closing: Decimal;
  readonly from: string;
}

export interface TradingMove {
  readonly amount: string;
  readonly at: string;
}

export function tradingBridge(
  value: readonly ValuePoint[],
  pnl: readonly ValuePoint[],
  deposits: readonly TradingMove[] | null,
  withdrawals: readonly TradingMove[] | null,
): TradingBridge | null {
  const opening = dec(value[0]?.value);
  const closing = dec(value.at(-1)?.value);
  const start = dec(pnl[0]?.value);
  const end = dec(pnl.at(-1)?.value);
  if (opening === null || closing === null || start === null || end === null) return null;
  const from = value[0]!.at;
  const within = (moves: readonly TradingMove[] | null) =>
    moves === null ? null : sumOf(moves.filter((m) => Date.parse(m.at) >= Date.parse(from)).map((m) => dec(m.amount) ?? 0n));
  const into = within(deposits);
  const out = within(withdrawals);
  const trades = end - start;
  return {
    opening: decOrNull(opening)!,
    deposits: decOrNull(into),
    withdrawals: decOrNull(out),
    other: decOrNull(closing - opening - trades - (into ?? 0n) + (out ?? 0n))!,
    trades: decOrNull(trades)!,
    closing: decOrNull(closing)!,
    from,
  };
}
