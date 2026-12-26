/**
 * YOUR NIGHT, AGAIN: the sums. Pure: public records in, facts out. No clock, no network, no float for money (bigint, 18 decimals).
 *
 * A trade: one coin from flat to flat. Its result = sold - bought - fees + funding, all from the exchange's own record.
 * "Out now" at a moment = the same sum up to that moment, plus selling what is held at that moment's price, minus the fee for it.
 * The line speaks once per trade, at the first moment (a fill, or the close of a candle) at which "out now" is a bigger loss than any
 * trade closed before that moment, once at least EIGHT trades have closed. It never looks at anything later.
 */
export const S = 10n ** 18n,
  HOUR = 3_600_000,
  DAY = 86_400_000,
  BEFORE = 8;
export const dec = (x) => {
  const s = String(x),
    n = s[0] === '-',
    b = n ? s.slice(1) : s;
  if (!/^\d+(\.\d+)?$/.test(b)) throw new Error('not a number: ' + s);
  const [w, f = ''] = b.split('.');
  const v = BigInt(w + f.slice(0, 18).padEnd(18, '0'));
  return n ? -v : v;
};
export const abs = (a) => (a < 0n ? -a : a);
/** Halves away from zero. */
export const over = (a, b) => {
  const neg = a < 0n !== b < 0n,
    n = abs(a),
    d = abs(b),
    q = (2n * n + d) / (2n * d);
  return neg ? -q : q;
};
export const mul = (a, b) => over(a * b, S);
const SIX = 10n ** 12n;
export const cents = (v) => over(v, 10n ** 16n);

/** The exchange's fills, perps only, each once, in the order they happened. Several in one millisecond follow from what was held before each. */
export function fillsOf(raw) {
  const once = new Map();
  for (const f of raw)
    if (!f.coin.startsWith('@') && !f.coin.includes('/')) once.set(`${f.tid}:${f.oid}:${f.side}:${f.sz}:${f.startPosition}`, f);
  const all = [...once.values()].map((f) => {
    if (f.feeToken !== 'USDC' && Number(f.fee) !== 0) throw new Error('a fee in another coin');
    const sz = dec(f.sz),
      before = dec(f.startPosition),
      d = f.side === 'B' ? sz : -sz;
    return {
      coin: f.coin,
      t: f.time,
      d,
      sz,
      px: dec(f.px),
      before,
      after: before + d,
      fee: dec(f.fee),
      oid: f.oid,
      taker: f.crossed,
      forced: Boolean(f.liquidation) && /Liquidat/i.test(f.dir ?? ''),
      said: dec(f.closedPnl),
    };
  });
  const by = new Map();
  for (const f of all) (by.get(f.coin) ?? by.set(f.coin, []).get(f.coin)).push(f);
  const out = [];
  for (const list of by.values()) {
    list.sort((a, b) => a.t - b.t);
    let held = null;
    for (let i = 0; i < list.length;) {
      let j = i;
      while (j < list.length && list[j].t === list[i].t) j += 1;
      const rest = list.slice(i, j),
        should = held;
      let first = true;
      if (held === null || !rest.some((f) => f.before === held)) {
        const ends = new Set(rest.map((f) => f.after));
        held = (rest.find((f) => !ends.has(f.before)) ?? rest[0]).before;
      }
      while (rest.length) {
        let k = rest.findIndex((f) => f.before === held);
        const lost = k < 0;
        if (lost) k = 0;
        const [f] = rest.splice(k, 1);
        f.gap = lost || (first && should !== null && f.before !== should);
        first = false;
        out.push(f);
        held = f.after;
      }
      i = j;
    }
  }
  return out;
}

/** Flat to flat. `whole`: we saw it open, close and everything between; only such a trade can be lived again. */
export function tradesOf(fills) {
  const open = new Map(),
    done = [];
  let n = 0;
  const met = new Set();
  const begin = (f, whole) => {
    const t = {
      n: n++,
      coin: f.coin,
      from: f.t,
      to: null,
      side: 0,
      whole,
      legs: [],
      fund: [],
      forced: false,
      was: met.has(f.coin) ? 0n : f.before,
    };
    met.add(f.coin);
    open.set(f.coin, t);
    return t;
  };
  const put = (t, f, d, fee, held) => {
    t.legs.push({ t: f.t, d, px: f.px, fee, held, taker: f.taker, forced: f.forced, oid: f.oid });
    if (f.forced) t.forced = true;
  };
  for (const f of fills) {
    let t = open.get(f.coin);
    if (t && f.gap) {
      t.whole = false;
      if (f.before === 0n) {
        t.to = f.t;
        t.unseen = true;
        done.push(t);
        open.delete(f.coin);
        t = undefined;
      }
    } // it ended where we couldn't see
    if (!t) t = begin(f, f.before === 0n);
    if (!t.side) t.side = (f.before === 0n ? f.after : f.before) > 0n ? 1 : -1;
    if (f.before !== 0n && f.after !== 0n && f.before > 0n !== f.after > 0n) {
      const first = over(f.fee * abs(f.before), f.sz);
      put(t, f, -f.before, first, 0n);
      t.said = (t.said ?? 0n) + f.said;
      t.to = f.t;
      done.push(t);
      open.delete(f.coin);
      const u = begin(f, true);
      u.side = f.after > 0n ? 1 : -1;
      put(u, f, f.after, f.fee - first, f.after);
    } else {
      put(t, f, f.d, f.fee, f.after);
      t.said = (t.said ?? 0n) + f.said;
      if (f.after === 0n) {
        t.to = f.t;
        done.push(t);
        open.delete(f.coin);
      }
    }
  }
  // The exchange rounds the entry price it books against, which moves its own figure by cents. More than that means the record has a hole.
  for (const t of done)
    if (t.whole) {
      const sums = t.legs.reduce((a, l) => a - mul(l.d, l.px), 0n),
        value = t.legs.reduce((a, l) => a + abs(mul(l.d, l.px)), 0n);
      if (abs(sums - t.said) > S + value / 2000n) t.whole = false;
    }
  return { done: done.sort((a, b) => a.to - b.to || a.n - b.n), open: [...open.values()] };
}

/** What was held at the full hour `h` (a fill in that very millisecond counts). `was`: held before the record starts. */
const heldAt = (t, h) => {
  let held = t.was;
  for (const l of t.legs) {
    if (l.t > h) break;
    held = l.held;
  }
  return held;
};
/**
 * Funding is paid on the hour to what is held then. Recent rows are one hour each. Older ones are a whole day in one row, stamped at its
 * start: that day is shared over the hours in which it was held, by size and that hour's rate (by size alone where a rate is missing), and
 * the last hour takes what rounding leaves, so every row comes out whole. `rates`: hour -> rate, for this coin.
 */
export function addFunding(trades, raw, rates = new Map()) {
  const by = new Map();
  for (const t of trades) {
    t.fund = [];
    (by.get(t.coin) ?? by.set(t.coin, []).get(t.coin)).push(t);
  }
  let lost = 0n;
  for (const { time, delta: r } of raw) {
    const mine = by.get(r.coin),
      paid = dec(r.usdc);
    if (!mine) {
      lost += paid;
      continue;
    }
    const start = Math.floor(time / HOUR) * HOUR;
    if (!r.nSamples || (r.nSamples === 1 && start % DAY !== 0)) {
      const t = mine.find((x) => (x.from <= time || x.was) && (x.to ?? Infinity) > start) ?? null;
      if (t) t.fund.push({ t: time, usd: paid });
      else lost += paid;
      continue;
    }
    const slots = [];
    for (let h = start; h < start + DAY; h += HOUR)
      for (const t of mine)
        if ((t.from <= h || t.was) && (t.to ?? Infinity) > h) {
          const size = abs(heldAt(t, h));
          if (size) slots.push({ t, h, size, rate: rates.get(`${r.coin}:${h}`) });
        }
    if (!slots.length) {
      lost += paid;
      continue;
    }
    const rated = slots.every((s) => s.rate !== undefined);
    let w = slots.map((s) => (rated ? (s.size * s.rate) / S : s.size));
    let all = w.reduce((a, b) => a + b, 0n);
    if (all === 0n || (w.some((x) => x < 0n) && w.some((x) => x > 0n) && abs(all) * 4n < w.reduce((a, b) => a + abs(b), 0n))) {
      w = slots.map((s) => s.size);
      all = w.reduce((a, b) => a + b, 0n);
    }
    let left = paid;
    slots.forEach((s, i) => {
      const usd = i === slots.length - 1 ? left : over(paid * w[i], all);
      left -= usd;
      s.t.fund.push({ t: s.h, usd });
    });
  }
  for (const t of trades) t.fund.sort((a, b) => a.t - b.t);
  return lost;
}
/** What the whole trade came to. A trade we didn't see open: what the exchange booked on the part we did see. */
export const resultOf = (t) => {
  const fees = t.legs.reduce((a, l) => a + l.fee, 0n),
    fund = t.fund.reduce((a, f) => a + f.usd, 0n);
  return (t.whole ? -t.legs.reduce((a, l) => a + mul(l.d, l.px), 0n) : (t.said ?? 0n)) - fees + fund;
};

/** The biggest loss among the trades closed before each moment. */
export function recordOf(done) {
  const steps = [];
  let worst = 0n,
    count = 0;
  for (const t of done) {
    count += 1;
    const r = resultOf(t);
    if (r < worst) worst = r;
    steps.push({ t: t.to, worst, count });
  }
  return (at) => {
    let lo = 0,
      hi = steps.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (steps[m].t < at) lo = m + 1;
      else hi = m;
    }
    return lo ? steps[lo - 1] : { worst: 0n, count: 0 };
  };
}
/** The share the exchange last took for selling at the market before `at`: on this coin, else on any. Null: never yet. */
export function rateOf(fills) {
  const takes = fills.filter((f) => f.taker && !f.forced && f.fee > 0n).sort((a, b) => a.t - b.t);
  return (coin, at) => {
    let any = null;
    for (let i = takes.length - 1; i >= 0; i--) {
      const f = takes[i];
      if (f.t > at) continue;
      const r = over(f.fee * S, mul(f.sz, f.px));
      if (f.coin === coin) return r;
      any ??= r;
      if (at - f.t > 90 * DAY) break;
    }
    return any;
  };
}
export const BASE_RATE = dec('0.00045');

/** Every moment of one trade whose price is known: each fill, and each candle's close. `bars`: [open ms, o, h, l, c, close ms] as decimals. */
export function walk(t, bars, rate) {
  const pts = [];
  let cash = 0n,
    fees = 0n,
    fund = 0n,
    held = 0n,
    i = 0,
    k = 0;
  const pay = (until) => {
    while (k < t.fund.length && t.fund[k].t <= until) fund += t.fund[k++].usd;
  };
  const push = (at, px, kind) => {
    const fee = over(mul(mul(abs(held), px), rate), SIX) * SIX;
    pts.push({ t: at, px, held, kind, out: cash + mul(held, px) - fees + fund - (held ? fee : 0n), fee: held ? fee : 0n });
  };
  const fill = (until) => {
    while (i < t.legs.length && t.legs[i].t <= until) {
      const at = t.legs[i].t;
      let l;
      while (i < t.legs.length && t.legs[i].t === at) {
        l = t.legs[i++];
        cash -= mul(l.d, l.px);
        fees += l.fee;
        held = l.held;
      }
      pay(at);
      push(at, l.px, 'fill');
    }
  };
  for (const b of bars) {
    const end = b[0] + b[5];
    if (end <= t.from) continue;
    if (end > t.to) break;
    fill(end);
    if (held === 0n) break;
    pay(end);
    push(end, b[4], 'close');
  }
  fill(t.to);
  return pts;
}
/** When the line speaks in this trade, or null. */
export function speaks(pts, record, to) {
  for (const p of pts) {
    if (p.held === 0n || p.t >= to) continue;
    const was = record(p.t);
    if (was.count >= BEFORE && was.worst < 0n && p.out < was.worst) return { ...p, was: was.worst, count: was.count };
  }
  return null;
}
