/** One account's year: its worst trade, when the line speaks there, and what the same line did all year. Shared by the page and by the count on GitHub. */
import * as e from './engine.mjs';
import { STEP, stepFor } from './door.mjs';
const H = e.HOUR;
export const YEAR = 365 * e.DAY;
export async function readYear(d, user, now, tell = () => {}) {
  const from = now - YEAR,
    f = await d.fills(user, from, (n) => tell('fills', n));
  const fills = e.fillsOf(f.all),
    { done, open } = e.tradesOf(fills);
  const first = f.all.reduce((a, x) => Math.min(a, x.time), now); // the exchange gives the newest 10,000: then the year starts later
  const cut = f.all.length >= 9900;
  let fund = { all: [], whole: true };
  if (fills.length) {
    tell('funding', 0);
    fund = await d.funding(user, first - e.DAY);
  }
  e.addFunding([...done, ...open], fund.all);
  return {
    user,
    now,
    raw: f.all,
    first,
    cut,
    fills,
    done,
    open,
    funding: fund.all,
    fundingWhole: fund.whole,
    rates: new Map(),
    rate: e.rateOf(fills),
  };
}
export const worstOf = (y) =>
  y.done
    .filter((t) => t.whole)
    .map((t) => [t, e.resultOf(t)])
    .sort((a, b) => (a[1] < b[1] ? -1 : 1))[0] ?? null;
/** The hourly rates of the days a trade ran, so that days booked as one row are shared exactly as they were paid. */
export async function exactFunding(d, y, list) {
  for (const t of list) {
    const a = Math.floor(t.from / e.DAY) * e.DAY,
      b = Math.ceil(t.to / e.DAY) * e.DAY;
    if (!t.fund.length || y.funding.every((r) => r.delta.coin !== t.coin || !r.delta.nSamples || r.time < a || r.time >= b)) continue;
    for (const [k, v] of await d.rates(t.coin, a, b)) y.rates.set(k, e.dec(v));
  }
  e.addFunding([...y.done, ...y.open], y.funding, y.rates);
}
const toBars = (raw) => raw.map(([t, o, h, l, c, ms]) => [t, e.dec(o), e.dec(h), e.dec(l), e.dec(c), ms]);
export async function barsFor(d, y, t, lead = 0) {
  const step = stepFor(t.from - lead * H, t.to, y.now);
  const ms = STEP[step];
  return { step, bars: toBars(await d.bars(t.coin, step, Math.floor((t.from - lead * H) / ms) * ms - ms, t.to + 6 * H)) };
}
export function lived(y, t, bars, record = e.recordOf(y.done)) {
  const rate = y.rate(t.coin, t.from) ?? e.BASE_RATE,
    pts = e.walk(t, bars, rate),
    line = e.speaks(pts, record, t.to);
  return { t, pts, line, rate, then: e.resultOf(t) };
}
/** Every trade of the year in which the line could speak. Candles are asked for once per coin and stretch. Returns what it did, and what we couldn't see. */
export async function allYear(d, y, tell = () => {}, stop = () => false) {
  const record = e.recordOf(y.done),
    could = [],
    blind = [];
  let quiet = 0;
  for (const t of y.done) {
    const was = record(t.to);
    if (was.count < e.BEFORE || was.worst === 0n) {
      quiet++;
      continue;
    }
    if (!t.whole) {
      blind.push(t);
      continue;
    }
    const start = record(t.from).worst,
      peak = t.legs.reduce((a, l) => {
        const v = e.mul(e.abs(l.held), l.px);
        return v > a ? v : a;
      }, 0n);
    if (t.side > 0 && (peak * 11n) / 10n < -start && start !== 0n) {
      quiet++;
      continue;
    }
    could.push(t);
  }
  const asks = [];
  const by = new Map();
  for (const t of could) {
    const step = stepFor(t.from, t.to, y.now),
      k = `${t.coin}|${step}`;
    (by.get(k) ?? by.set(k, []).get(k)).push(t);
  }
  for (const [k, list] of by) {
    const [coin, step] = k.split('|'),
      ms = STEP[step];
    list.sort((a, b) => a.from - b.from);
    let cur = null;
    for (const t of list) {
      if (cur && (Math.max(cur.to, t.to) - cur.from) / ms < 4500 && (t.from - cur.to) / ms < 1200) {
        cur.to = Math.max(cur.to, t.to);
        cur.list.push(t);
      } else asks.push((cur = { coin, step, from: t.from, to: t.to, list: [t] }));
    }
  }
  const spoke = [];
  let seen = 0,
    n = 0,
    left = 0;
  for (const a of asks) {
    if (stop()) {
      left += a.list.length;
      continue;
    }
    tell('year', ++n / asks.length);
    let bars;
    try {
      const ms = STEP[a.step];
      bars = toBars(await d.bars(a.coin, a.step, Math.floor(a.from / ms) * ms, a.to));
    } catch {
      blind.push(...a.list);
      continue;
    }
    for (const t of a.list) {
      const mine = bars.filter((b) => b[0] + b[5] > t.from && b[0] <= t.to);
      if (!mine.length && t.to - t.from > 2 * STEP[a.step]) {
        blind.push(t);
        continue;
      }
      seen++;
      const l = lived(y, t, mine, record);
      if (l.line) spoke.push(l);
    }
  }
  return { spoke, seen, quiet, blind: blind.length, left, asks: asks.length };
}
