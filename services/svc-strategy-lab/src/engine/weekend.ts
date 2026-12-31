import { SCALE, parseAmount, type Amount } from '@intafaced/money-math';
import { BPS, need, short, type Candle } from '../fx.js';
import type { TestSpec } from './work-out.js';

const H = 3_600_000;
const day = 24 * H;
// exp(±0.01), rounded outwards at 18 decimal places. No conversion from a money amount to floating point.
const UP = parseAmount('1.010050167084168058'),
  DOWN = parseAmount('0.990049833749168053');
const LIQUID = parseAmount('1000000');
/** One coin from this test only. No book or volume ranking here, so always assume the widest slippage tier. */
function liquid(rows: ReadonlyMap<number, Candle>, saturday: number) {
  const volume: Amount[] = [];
  const returns = new Set<bigint>();
  let changes = 0;
  for (let d = 1; d <= 30; d++) {
    const t = saturday - d * day;
    let v = 0n;
    for (let hour = 0; hour < 24; hour++) {
      const b = rows.get(t + hour * H);
      if (!b) return false;
      v += b.v;
    }
    const close = need(rows.get(t + 23 * H)).c;
    volume.push((close * v) / SCALE);
    const before = rows.get(t - H)?.c;
    if (before && before > 0n) {
      changes++;
      returns.add((close * SCALE) / before);
    }
  }
  volume.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return changes >= 10 && returns.size > 1 && need(volume[14]) + need(volume[15]) >= 2n * LIQUID;
}
export function weekendPaper({
  bars,
  tradeFrom,
  spanMs,
  money,
  costs,
  funding,
}: Pick<TestSpec, 'bars' | 'tradeFrom' | 'spanMs' | 'money' | 'costs' | 'funding'>) {
  if (spanMs !== H || !bars[tradeFrom]) return null;
  const rows = new Map(bars.map((b) => [b.t, b]));
  const fees = 2n * (costs.venueFeeBps + costs.appFeeBps) + 24n * SCALE;
  let net = 0n,
    trades = 0,
    skipped = 0,
    unknown = 0;
  for (const { t, o } of bars.slice(tradeFrom)) {
    const utc = new Date(t);
    if (utc.getUTCDay() !== 0 || utc.getUTCHours() !== 20 || !rows.has(t + 7 * H)) continue;
    const saturday = t - 44 * H;
    const start = rows.get(saturday)?.o;
    if (!start || o <= 0n || !liquid(rows, saturday)) {
      skipped++;
      continue;
    }
    const side = o * SCALE >= start * UP ? -1n : o * SCALE <= start * DOWN ? 1n : 0n;
    if (!side) {
      skipped++;
      continue;
    }
    let sum = 0n,
      complete = true;
    for (let i = 1; i <= 8; i++) {
      const rate = funding.get(t + i * H);
      if (rate === undefined || !rows.has(t + (i - 1) * H)) {
        complete = false;
        break;
      }
      sum += rate;
    }
    if (!complete) {
      unknown++;
      continue;
    }
    const close = need(rows.get(t + 7 * H)).c;
    net += (money * (side * (((close - o) * SCALE) / o - sum) - (fees * SCALE) / BPS)) / SCALE;
    trades++;
  }
  if (!trades && !unknown) return null;
  const result = unknown
    ? 'Result unavailable because a candle or funding rate is missing.'
    : (net < 0n ? 'Lost $' : 'Made $') +
      short(net < 0n ? -net : net) +
      ' over ' +
      trades +
      ' trades after fees, funding and estimated slippage.';
  return {
    net: unknown ? null : net,
    trades,
    skipped,
    unknown,
    words:
      result +
      ' ' +
      skipped +
      ' weekends skipped. Paper only, on this coin. At Sunday 20:00 UTC, trade against a log move of at least 1% since Saturday 00:00. Close Monday 04:00. Uses candle prices, the same starting sum each time, 30 days of volume and 24 basis points of slippage.',
  };
}
