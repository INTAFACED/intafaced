import { dec, diffAtTick, percentChange, ratioText, roundToTick, sub, times, ratio, type Decimal, type Scaled } from './decimal';

export interface Pt {
  time: number;
  price: Decimal;
}

export const FIB_LEVELS: readonly Decimal[] = ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1'];
export const EXTENSION_LEVELS: readonly Decimal[] = ['0', '0.618', '1', '1.618', '2.618'];
const GANN_FAN_RATIOS: readonly Decimal[] = ['0.125', '0.25', '0.5', '1', '2', '4', '8'];

export type Refusal = 'degenerate' | 'collinear' | 'wrong-side' | 'no-risk' | 'bad-levels' | 'bad-price' | 'bad-tick' | 'outside-bars';

export interface LevelPrice {
  level: Decimal;
  price: Decimal;
}

export function retracementPrices(a: Pt, b: Pt, levels: readonly Decimal[], tick: Decimal): LevelPrice[] | Refusal {
  const pa = dec(a.price);
  const pb = dec(b.price);
  if (pa === null || pb === null) return 'bad-price';
  return levelsFrom(sub(pa, pb), pb, levels, tick, (base, diff, r) => base + times(diff, r));
}

export function extensionPrices(a: Pt, b: Pt, c: Pt, levels: readonly Decimal[], tick: Decimal): LevelPrice[] | Refusal {
  const pa = dec(a.price);
  const pb = dec(b.price);
  const pc = dec(c.price);
  if (pa === null || pb === null || pc === null) return 'bad-price';
  return levelsFrom(sub(pb, pa), pc, levels, tick, (base, diff, r) => base + times(diff, r));
}

function levelsFrom(
  diff: Scaled,
  base: Scaled | null,
  levels: readonly Decimal[],
  tick: Decimal,
  at: (base: Scaled, diff: Scaled, r: Scaled) => Scaled,
): LevelPrice[] | Refusal {
  if (base === null) return 'bad-price';
  if (levels.length === 0) return 'bad-levels';
  const out: LevelPrice[] = [];
  for (const level of levels) {
    const r = dec(level);
    if (r === null) return 'bad-levels';
    const price = roundToTick(at(base, diff, r), tick);
    if (price === null) return 'bad-tick';
    out.push({ level, price });
  }
  return out;
}

export function collinear(a: Pt, b: Pt, c: Pt): boolean {
  const pa = dec(a.price);
  const pb = dec(b.price);
  const pc = dec(c.price);
  if (pa === null || pb === null || pc === null) return false;
  const dt1 = BigInt(b.time - a.time);
  const dp1 = pb - pa;
  const dt2 = BigInt(c.time - a.time);
  const dp2 = pc - pa;
  return dt1 * dp2 - dt2 * dp1 === 0n;
}

export interface PositionFigures {
  side: 'long' | 'short';
  entry: Decimal;
  stop: Decimal;
  target: Decimal;
  risk: Decimal;
  reward: Decimal;
  riskPct: Decimal;
  rewardPct: Decimal;
  ratio: Decimal;
}

export function positionFigures(side: 'long' | 'short', entry: Pt, stop: Pt, target: Pt, tick: Decimal): PositionFigures | Refusal {
  const e = dec(entry.price);
  const s = dec(stop.price);
  const t = dec(target.price);
  if (e === null || s === null || t === null || dec(tick) === null) return 'bad-price';
  const rightSide = side === 'long' ? s < e && e < t : t < e && e < s;
  if (!rightSide) return 'wrong-side';
  const riskScaled = e > s ? e - s : s - e;
  const rewardScaled = t > e ? t - e : e - t;
  if (riskScaled === 0n) return 'no-risk';
  const risk = diffAtTick(entry.price, stop.price, tick);
  const reward = diffAtTick(entry.price, target.price, tick);
  const ratioValue = ratioText(rewardScaled, riskScaled);
  const riskPct = percentChange(entry.price, stop.price);
  const rewardPct = percentChange(entry.price, target.price);
  if (risk === null || reward === null || ratioValue === null || riskPct === null || rewardPct === null) return 'bad-tick';
  return {
    side,
    entry: entry.price,
    stop: stop.price,
    target: target.price,
    risk: stripSign(risk),
    reward: stripSign(reward),
    riskPct: stripSign(riskPct),
    rewardPct: stripSign(rewardPct),
    ratio: ratioValue,
  };
}

const stripSign = (value: Decimal): Decimal => value.replace(/^-/, '');

export interface MeasureFigures {
  bars: number;
  priceDiff: Decimal;
  pct: Decimal | null;
  span: string;
}

export function measureFigures(a: Pt, b: Pt, tick: Decimal, indexOf: (time: number) => number | null): MeasureFigures | Refusal {
  const diff = diffAtTick(a.price, b.price, tick);
  if (diff === null) return 'bad-price';
  const ia = indexOf(a.time);
  const ib = indexOf(b.time);
  if (ia === null || ib === null) return 'outside-bars';
  return {
    bars: Math.abs(ib - ia),
    priceDiff: diff,
    pct: percentChange(a.price, b.price),
    span: formatSpan(Math.abs(b.time - a.time)),
  };
}

function formatSpan(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3_600);
  const m = Math.floor((total % 3_600) / 60);
  return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export function magnetSnap(
  candidates: readonly Decimal[],
  pointerY: number,
  yOf: (price: Decimal) => number | null,
  sensitivityPx: number,
): Decimal | null {
  let best: Decimal | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const y = yOf(candidate);
    if (y === null || !Number.isFinite(y)) continue;
    const distance = Math.abs(y - pointerY);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best !== null && bestDistance <= sensitivityPx ? best : null;
}

export const barPrices = (bar: { o: Decimal; h: Decimal; l: Decimal; c: Decimal }): Decimal[] => [bar.o, bar.h, bar.l, bar.c];

export function gannSlopes(
  a: Pt,
  b: Pt,
  tick: Decimal,
  indexOf: (time: number) => number | null,
): Array<{ ratio: Decimal; slope: Decimal }> | Refusal {
  const ia = indexOf(a.time);
  const ib = indexOf(b.time);
  if (ia === null || ib === null) return 'outside-bars';
  const dx = ib - ia;
  const pa = dec(a.price);
  const pb = dec(b.price);
  if (pa === null || pb === null) return 'bad-price';
  if (dx === 0) return 'degenerate';
  const base = ratio(pb - pa, BigInt(dx) * 10n ** 18n);
  if (base === null) return 'degenerate';
  const out: Array<{ ratio: Decimal; slope: Decimal }> = [];
  for (const r of GANN_FAN_RATIOS) {
    const rs = dec(r);
    if (rs === null) return 'bad-levels';
    const slope = roundToTick(times(base, rs), tick);
    if (slope === null) return 'bad-tick';
    out.push({ ratio: r, slope });
  }
  return out;
}
