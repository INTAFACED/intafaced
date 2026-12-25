import {
  DAY_LINE_STEP_MS,
  TRADE_DAY_LINES,
  decodeCompactDayLine,
  type DayLine,
  type DayLines,
  type DayLineStep,
} from '@intafaced/contracts/trade-day-lines-procedures';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseUnboundedAmount } from '@intafaced/money-math';
import type { Outcome, Poller } from './poll';
import type { Source } from './source';
import type { DataEnv } from './types';

/** Our service refreshes top markets every 5m and the rest every 10–30m; live endpoints come from 5s quotes. */
export const DAY_LINES_INTERVAL_MS = 120_000;
const HOURS = 25;
const HOUR_MS = 60 * 60_000;
/** Matches server's `SHOWN_FOR_MS`: hourly callers don't display staleness gaps, so lines older than 2h are omitted. */
const HOURLY_SHOWN_FOR_MS = 2 * HOUR_MS;

export const candlesOf = (line: DayLine): VenueCandle[] =>
  line.openAt.map((openAt, i) => ({
    openAt,
    openPrice: line.open[i]!,
    highPrice: line.high[i]!,
    lowPrice: line.low[i]!,
    closePrice: line.close[i]!,
    baseVolume: line.volume[i]!,
  }));

export interface DecodedDayLines {
  readonly kept: boolean;
  /** Server clock from compact replies; null when talking to an older server without `asOf`. */
  readonly asOf: number | null;
  readonly lines: Record<string, DayLine>;
}

/** Decodes a `facts.dayLines` reply (compact, legacy, or mixed) into full `DayLine` records without precision loss. */
export function decodeDayLinesAnswer(answer: DayLines, every: DayLineStep = '30m'): DecodedDayLines {
  const lines: Record<string, DayLine> = { ...answer.lines };
  if (answer.compact) {
    const stepMs = DAY_LINE_STEP_MS[every];
    for (const [symbol, compact] of Object.entries(answer.compact)) {
      const decoded = decodeCompactDayLine(compact, stepMs);
      if (decoded !== null) lines[symbol] = decoded;
    }
  }
  const parsedAsOf = answer.asOf === undefined ? NaN : Date.parse(answer.asOf);
  return { kept: answer.kept, asOf: Number.isFinite(parsedAsOf) ? parsedAsOf : null, lines };
}

const hourlyCache = new WeakMap<DayLine, DayLine | null>();

function parseExactAmount(raw: string): bigint | null {
  try {
    return parseUnboundedAmount(raw);
  } catch {
    return null;
  }
}

/**
 * Derives whole-hour candles from a 30-minute `DayLine` using exact BigInt decimal arithmetic (zero floating point),
 * matching `svc-trade`'s server-side `hourly()` rollup bit-for-bit.
 * Returns `null` (never rounding or throwing) if any candle exceeds 18 fractional decimal places, so one symbol cannot break others.
 */
export function hourlyDayLine(line: DayLine): DayLine | null {
  const hit = hourlyCache.get(line);
  if (hit !== undefined) return hit;
  const oldest = Date.parse(line.readAt) - HOURS * HOUR_MS;
  const openAt: string[] = [];
  const open: string[] = [];
  const high: string[] = [];
  const low: string[] = [];
  const close: string[] = [];
  const volume: string[] = [];

  let curOpenAt: number | null = null;
  let curHigh = 0n;
  let curLow = 0n;
  let curClose = 0n;
  let curVolume = 0n;

  const flush = () => {
    if (curOpenAt === null) return;
    high.push(formatAmount(curHigh));
    low.push(formatAmount(curLow));
    close.push(formatAmount(curClose));
    volume.push(formatAmount(curVolume));
  };

  for (let i = 0; i < line.openAt.length; i += 1) {
    const tRaw = line.openAt[i];
    const oRaw = line.open[i];
    const hRaw = line.high[i];
    const lRaw = line.low[i];
    const cRaw = line.close[i];
    const vRaw = line.volume[i];
    if (tRaw === undefined || oRaw === undefined || hRaw === undefined || lRaw === undefined || cRaw === undefined || vRaw === undefined) {
      continue;
    }
    const t = Date.parse(tRaw);
    if (!Number.isFinite(t)) continue;
    const bucket = Math.floor(t / HOUR_MS) * HOUR_MS;
    const o = parseExactAmount(oRaw);
    const h = parseExactAmount(hRaw);
    const l = parseExactAmount(lRaw);
    const c = parseExactAmount(cRaw);
    const v = parseExactAmount(vRaw);
    if (o === null || h === null || l === null || c === null || v === null) {
      hourlyCache.set(line, null);
      return null;
    }
    if (bucket !== curOpenAt) {
      if (bucket > oldest) {
        flush();
        curOpenAt = bucket;
        openAt.push(new Date(bucket).toISOString());
        open.push(formatAmount(o));
        curHigh = h;
        curLow = l;
        curClose = c;
        curVolume = v;
      }
      continue;
    }
    if (h > curHigh) curHigh = h;
    if (l < curLow) curLow = l;
    curClose = c;
    curVolume += v;
  }
  flush();

  const out: DayLine = { readAt: line.readAt, openAt, open, high, low, close, volume };
  hourlyCache.set(line, out);
  return out;
}

/** Derives fresh (<2h) hourly lines for every market from the shared 30m lines (matches `facts.dayLines?every=1h`). */
export function hourlyDayLines(lines: Readonly<Record<string, DayLine>>, nowMs: number): Record<string, DayLine> {
  const oldest = nowMs - HOURLY_SHOWN_FOR_MS;
  const out: Record<string, DayLine> = {};
  for (const [symbol, line] of Object.entries(lines)) {
    if (Date.parse(line.readAt) < oldest) continue;
    const rolled = hourlyDayLine(line);
    if (rolled !== null) out[symbol] = rolled;
  }
  return out;
}

/** Tracks pollers talking to an older `svc-trade` that rejects `{ compact: true }` with HTTP 400. */
const legacyDayLinesOnly = new WeakSet<Poller>();

async function fetchHalfHours(env: DataEnv, signal: AbortSignal): Promise<Outcome<DecodedDayLines>> {
  const tryCompact = !legacyDayLinesOnly.has(env.poller);
  let res = await env.api.call(TRADE_DAY_LINES, tryCompact ? { every: '30m', compact: true } : { every: '30m' }, { signal });
  if (!res.ok && tryCompact && res.status === 400) {
    legacyDayLinesOnly.add(env.poller);
    res = await env.api.call(TRADE_DAY_LINES, { every: '30m' }, { signal });
  }
  if (!res.ok) return res;
  return { ok: true, data: decodeDayLinesAnswer(res.data, '30m') };
}

/** Single shared `facts.dayLines?every=30m` source: both half-hour charts and derived hourly lines read from this one poll. */
export function halfHourLinesSource(env: DataEnv): Source<DecodedDayLines> {
  return env.poller.source('venue-half-hours', (signal) => fetchHalfHours(env, signal), {
    intervalMs: DAY_LINES_INTERVAL_MS,
  });
}
