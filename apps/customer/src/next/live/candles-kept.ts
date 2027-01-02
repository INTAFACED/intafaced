/**
 * The candles of the charts somebody had open, kept on this device. After a reload a chart draws them at once, as `old` and with their time, until the
 * newest are here: before, the large chart of the desk said "Loading" for as long as our service had to wait for its turn at the exchange, while every
 * price beside it was there (a walk on the beta, 25 Dec 2026). Only for drawing.
 */
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { keptHere } from '../../shared/kept-here';
import type { Candle, Time } from '../plug';

const NAME = 'intafaced.next.candles';
/** The charts of one desk with its list, or of a few markets that somebody went through. */
const MOST_CHARTS = 24;
const MOST_BARS = 240;
const EVERY_MS = 30_000;
const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const STEPS: Readonly<Record<string, number>> = { m: MINUTE, h: 60 * MINUTE, d: DAY, w: 7 * DAY };
/** So old they still belong on the chart: a line of minutes says nothing of a price hours later. */
const goodFor = (step: string): number => Math.min(DAY, 60 * Number.parseInt(step, 10) * (STEPS[step.slice(-1)] ?? 0));

type Row = readonly [t: number, o: number, h: number, l: number, c: number, v: number];
interface Chart {
  readonly at: Time;
  readonly rows: readonly Candle[];
}
type Kept = readonly (readonly [key: string, at: Time, rows: readonly Row[]])[];

let charts: Map<string, Chart> | null = null;
let changed = false;
function all(): Map<string, Chart> {
  if (charts) return charts;
  charts = new Map();
  try {
    const was = JSON.parse(keptHere.get(NAME) ?? '[]') as Kept;
    for (const [key, at, rows] of was) charts.set(key, { at, rows: rows.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })) });
  } catch {
    // unreadable: then nothing is kept
    charts.clear();
  }
  return charts;
}
/** `key`: the market and the step. */
export function keepCandles(key: string, at: Time, rows: readonly Candle[]): void {
  const now = all();
  if (rows.length === 0 || now.get(key)?.rows === rows) return;
  now.delete(key);
  now.set(key, { at, rows });
  for (const oldest of now.keys()) {
    if (now.size <= MOST_CHARTS) break;
    now.delete(oldest);
  }
  changed = true;
}
export function keptCandles(key: string): Chart | null {
  const one = all().get(key);
  return one && Date.now() - one.at <= goodFor(key.slice(key.lastIndexOf(' ') + 1)) ? one : null;
}

const packed = new WeakMap<readonly Candle[], readonly Row[]>();
function packRows(rows: readonly Candle[]): readonly Row[] {
  let out = packed.get(rows);
  if (!out) {
    out = rows.slice(-MOST_BARS).map(({ t, o, h, l, c, v }): Row => [t, o, h, l, c, v]);
    packed.set(rows, out);
  }
  return out;
}
function write(): void {
  if (!changed) return;
  changed = false;
  const now: Kept = [...all()].map(([key, { at, rows }]) => [key, at, packRows(rows)]);
  keptHere.set(NAME, JSON.stringify(now));
}
/** Which markets somebody looked at is theirs too: whoever signs out takes it away. */
export function startCandlesKept(): () => void {
  const hidden = () => {
    if (document.visibilityState === 'hidden') write();
  };
  const forget = onForgetDeviceSessionKeys(() => {
    charts = new Map();
    changed = false;
    keptHere.drop(NAME);
  });
  let idle: number | undefined;
  const writeSoon = () => {
    if (!changed) return;
    if (typeof requestIdleCallback === 'function') {
      if (idle !== undefined) return;
      idle = requestIdleCallback(
        () => {
          idle = undefined;
          write();
        },
        { timeout: 2_000 },
      );
    } else {
      write();
    }
  };
  const timer = setInterval(writeSoon, EVERY_MS);
  window.addEventListener('pagehide', write);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    clearInterval(timer);
    if (idle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
    forget();
    window.removeEventListener('pagehide', write);
    document.removeEventListener('visibilitychange', hidden);
    write();
  };
}
