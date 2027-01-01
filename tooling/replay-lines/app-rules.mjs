/**
 * The four sentences that spoke without proof (`project-state#5691`), replayed by the rules the app has on main (221a739):
 *
 *   1. `safe`: "... of your safe money is still in trading. Move it out?"  `live/lines/safe/engine.ts` (`safeStartLine`), `math.ts`
 *   2. `day`:  the day's loss and the offer of a limit                      `live/lines/day.ts`, `base/day-limit.ts`, svc-trade `daily-loss*.ts`
 *   3. `win`:  "Move $X of your $Y profit from trading to your wallet?"     `live/lines/safe/engine.ts` (`assessSafeWin`)
 *   4. `loss`: "How much can you lose?" for the first order ever            `base/use-loss-unit.ts`, `base/loss.ts`, `live/orders/rules.ts` (`riskAt`)
 *
 * Two worlds walk through one timeline side by side: what really happened, by the exchange's own numbers, and the same person who
 * presses the button every time. Until the first word they are one world, so whoever never hears a sentence can't end differently.
 * A forced close in the second world is only ever read off the difference to the first, because what the exchange did is known.
 *
 * Exact 18-decimal BigInt money, no look-ahead, no network. The verdicts' rules were written down before the first run.
 */
import {
  abs,
  add,
  div,
  max,
  min,
  mul,
  mulBps,
  ONE,
  parseDec,
  portfolioMarginState,
  singleMarketLiqMove,
  sub,
  tiersForCoin,
  ZERO,
} from './money.mjs';
import { expandBarSubPoints, inferClippedEntry, INTERVAL_MS } from './reconstruct.mjs';
import { buildDailyIndex, causalWorstDayMove } from './beta-two.mjs';
import { applyFinalMarks } from './guardian.mjs';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const CENT = parseDec('0.01');
const FEE = parseDec('1');
const LEAST = parseDec('2');
const MIN_ORDER = parseDec('10');
const MIN_DAY_CAPITAL = parseDec('10');
const MIN_START = parseDec('20');
const WIN_FROM = parseDec('50');
const WIN_LEAST = parseDec('10');
/** 0.00125 % an hour is the exchange's base rate; `math.ts` keeps 90 days of it, twice, for longs that can't be force-closed. */
const FUNDING_RESERVE = parseDec('0.054');
const ONE_PCT = parseDec('0.01');
const NEAR = parseDec('1.01');
const ISOLATED_LIKE = parseDec('1.5');
const MAJOR = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);
export const slipBps = (coin) => (MAJOR.has(coin) ? 25 : 50);

/** Locked before the first run. `after`: how somebody trades on once money has left. `seen`: when the app looks. */
export const APP_RULE_ARMS = Object.freeze([
  ...['0.25', '0.5', '0.75'].flatMap((share) =>
    ['same', 'smaller'].map((after) => ({ id: `safe_${Number(share) * 100}_${after}`, sentence: 'safe', share: parseDec(share), after })),
  ),
  { id: 'day_at_once', sentence: 'day', seen: 'at once', after: 'same' },
  { id: 'day_next_order', sentence: 'day', seen: 'next order', after: 'same' },
  { id: 'win_same', sentence: 'win', after: 'same' },
  { id: 'win_smaller', sentence: 'win', after: 'smaller' },
]);
/**
 * After money has left, the app fills in the usual size made smaller by the share that left, until the money is back (`base/smaller-next.ts`).
 * `exact`: they take what is filled in. `less`: only where it is below what they would have typed.
 */
export const FOLLOW_ARMS = Object.freeze([
  ...['0.25', '0.5', '0.75'].flatMap((share) =>
    ['exact', 'less'].map((follow) => ({
      id: `safe_${Number(share) * 100}_back_${follow}`,
      sentence: 'safe',
      share: parseDec(share),
      after: 'same',
      follow,
    })),
  ),
  ...['exact', 'less'].map((follow) => ({ id: `win_back_${follow}`, sentence: 'win', after: 'same', follow })),
]);
/**
 * January 2027. 1 and 3 with room for how somebody trades: of what is in trading, at least their largest trade of the last seven days
 * divided by `room` stays. 2 as it stands on main since intafaced#19583's words went in with #19804: a day that is past the limit offered
 * gets one that counts from the next day. 4: a forced close is near, with one of the two things a button could do about it.
 */
export const ROOMS = Object.freeze([1, 2, 3, 5]);
export const ROOM_ARMS = Object.freeze(
  [...['0.25', '0.5', '0.75'].map((share) => [`safe_${Number(share) * 100}`, { sentence: 'safe', share: parseDec(share) }]), ['win', { sentence: 'win' }]].flatMap(
    ([base, of]) => ROOMS.flatMap((room) => ['same', 'smaller'].map((after) => ({ id: `${base}_room${room}_${after}`, base, ...of, room, after }))),
  ),
);
export const DAY_ARMS = Object.freeze(
  ['both', 'lost'].flatMap((offers) =>
    ['at once', 'next order'].map((seen) => ({ id: `day_${offers}_${seen.replace(' ', '_')}`, sentence: 'day', offers, seen, after: 'same' })),
  ),
);
export const NEAR_ARMS = Object.freeze(
  ['0.1', '0.05', '0.02'].flatMap((within) =>
    ['stop', 'half'].map((act) => ({ id: `near_${Number(within) * 100}_${act}`, sentence: 'near', within: parseDec(within), act, after: 'same' })),
  ),
);
export const FIRST_ORDER_ARMS = Object.freeze(
  ['0.005', '0.01', '0.02', 'own'].flatMap((typed) =>
    ['against', 'for'].map((doubt) => ({ id: `loss_${typed}_${doubt}`, sentence: 'loss', typed, doubt })),
  ),
);

// ---------------------------------------------------------------- the app's own figures

const floorTo = (v, step) => (v / step) * step;
const ceilTo = (v, step) => ((v + step - 1n) / step) * step;
const floorCents = (v) => floorTo(v, CENT);
const ceilCents = (v) => ceilTo(v, CENT);

/** `base/day-limit.ts` `cleanStep` and `suggestDayLimit` with no safe money set. */
const STEPS = [
  [100000, 5000],
  [10000, 1000],
  [1000, 50],
  [200, 25],
  [50, 10],
  [10, 5],
  [1, 1],
].map(([from, to]) => [parseDec(String(from)), parseDec(String(to))]);
export function suggestDayLimit(equity) {
  if (equity <= ZERO) return null;
  const raw = min(equity / 20n, equity / 4n);
  for (const [from, to] of STEPS) if (raw >= from) return floorTo(raw, to);
  return ONE;
}
/** `live/lines/day.ts` `isBadDay`. */
export function isBadDay(lost, equity) {
  if (lost >= parseDec('25') && lost * 50n >= equity) return true;
  return lost >= parseDec('5') && lost * 20n >= equity;
}
/** `live/lines/safe/math.ts` `computeMaxSafeWithdrawal`, every trade read as cross: the public record doesn't say which weren't. */
export function maxSafeWithdrawal(open, equity, marketMap) {
  if (equity <= ZERO) return ZERO;
  if (open.length === 0) return equity;
  let held = ZERO;
  for (const p of open) {
    if (p.size < ZERO) return ZERO;
    if (singleMarketLiqMove(open, p.coin, equity, marketMap) !== null) return ZERO;
    const worth = mul(p.size, p.mark, 'ceil');
    held = add(held, add(worth, mul(worth, FUNDING_RESERVE, 'ceil')));
  }
  return max(ZERO, sub(sub(equity, held), CENT));
}
/** `assessSafeStatus`'s offer. Null: silent. */
export function safeOffer(target, outside, most) {
  if (outside >= target) return null;
  const short = sub(target, outside);
  const gross = ceilCents(add(short, FEE));
  const offer = gross <= most ? gross : floorCents(most);
  return offer >= LEAST && offer > FEE ? offer : null;
}
/** `assessSafeWin`'s offer. Null: silent. */
export function winOffer(trades, since, most) {
  let net = ZERO;
  let latest = null;
  for (const t of trades) {
    if (t.at <= since) continue;
    net = add(net, t.result);
    latest = t.result;
  }
  if (latest === null || latest <= ZERO || net < WIN_FROM) return null;
  const move = min(floorCents(net / 3n), floorCents(most));
  return move >= WIN_LEAST && move >= LEAST && move >= FEE * 5n ? move : null;
}

/** What may leave when the largest trade of the last seven days, those still open too, keeps its share behind it. */
export function leavesRoom(most, equity, sizes, open, room, at) {
  let largest = ZERO;
  for (const t of sizes) if (t.at > at - HABIT_MS && t.usd > largest) largest = t.usd;
  for (const usd of open) if (usd > largest) largest = usd;
  return min(most, max(ZERO, sub(equity, (largest + BigInt(room) - 1n) / BigInt(room))));
}
/** `base/worst-day.ts` `worstDayStopPrice`: half the coin's worst day, at most 0.85 of the way to the forced close. */
export function offeredStop(side, mark, toEnd, worstDay) {
  const away = min(worstDay / 2n, mulBps(toEnd, 8500, 'floor'));
  if (away < parseDec('0.0015')) return null;
  const gap = mul(mark, away, 'floor');
  return side === 'long' ? sub(mark, gap) : add(mark, gap);
}

const HABIT = { least: 3, most: 10 };
const HABIT_MS = 7 * DAY_MS;
const LEAST_FILLED = parseDec('12');
/**
 * `base/smaller-next.ts`, written a second time to check it. `opens`: the orders of the last seven days that opened or added something, the newest
 * first. `flows`: what left trading, below zero what came in, the newest first. Kept: `{ since, usual }`, or null.
 */
export function keptAfter(kept, opens, flows) {
  const placed = (from, to) => {
    let n = 0;
    for (const o of opens) if (o.at > from && o.at < to) n += 1;
    return n;
  };
  const start = (from) => {
    for (let i = flows.length - 1; i >= 0; i -= 1) {
      if (flows[i].at <= from || flows[i].out <= ZERO) continue;
      const habit = [];
      for (const o of opens) if (o.at < flows[i].at && habit.length < HABIT.most) habit.push(o);
      if (habit.length < HABIT.least) continue;
      const by = habit.map((o) => o.usd).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      return { since: Math.max(from, habit[2].at), usual: by[Math.floor((by.length - 1) / 2)] };
    }
    return null;
  };
  // Back is when at most a fiftieth of what left is still away. It ends there once three orders followed before the next money left.
  const end = (since) => {
    let [away, left] = [ZERO, ZERO];
    let at = since;
    for (let i = flows.length; i >= 0; i -= 1) {
      if (i < flows.length) {
        if (flows[i].at <= since) continue;
        at = flows[i].at;
        away = add(away, flows[i].out);
        if (flows[i].out > ZERO) left = add(left, flows[i].out);
      }
      if (away * 50n > left) continue;
      let next = Infinity;
      for (const f of flows) if (f.at > at && f.out > ZERO) next = Math.min(next, f.at);
      if (placed(at, next) >= 3) return at;
    }
    return null;
  };
  let now = kept ?? start(-Infinity);
  for (let over = now && end(now.since); over !== null && now; over = now && end(now.since)) now = start(over);
  return now;
}
/** Null: nothing is suggested. */
export function smallerNext(kept, flows, equity) {
  if (!kept || equity <= ZERO) return null;
  let left = ZERO;
  for (const f of flows) if (f.at > kept.since) left = add(left, f.out);
  const whole = add(equity, left);
  if (left <= ZERO || left * 100n < whole) return null;
  const next = floorTo(div(mul(kept.usual, equity, 'floor'), whole, 'floor'), ONE);
  return next < LEAST_FILLED ? null : { usual: kept.usual, left, next };
}

// ---------------------------------------------------------------- the price between two events

const RESOLUTIONS = Object.keys(INTERVAL_MS).sort((a, b) => INTERVAL_MS[a] - INTERVAL_MS[b]);

function firstAtOrAfter(bars, ms) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].openMs >= ms) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Every price point strictly inside `(from, to)`, always the finest candles all the open markets have at that time. Of a candle that
 * began before `from` only the close counts, of one that ends after `to` only the open: its extremes may lie outside the window.
 */
export function pricePoints(candlesByCoin, coins, from, to) {
  const known = coins.filter((c) => candlesByCoin?.get(c)?.size > 0);
  const points = [];
  let until = to;
  for (const iv of RESOLUTIONS) {
    if (until <= from || known.length === 0) break;
    const sets = known.map((c) => candlesByCoin.get(c).get(iv));
    if (sets.some((bars) => !bars || bars.length === 0)) continue;
    const step = INTERVAL_MS[iv];
    const begins = Math.max(from, ...sets.map((bars) => bars[0].openMs));
    if (begins >= until) continue;
    const slots = new Map();
    known.forEach((coin, k) => {
      const bars = sets[k];
      for (let i = firstAtOrAfter(bars, begins - step + 1); i < bars.length && bars[i].openMs < until; i += 1) {
        const bar = bars[i];
        if (!slots.has(bar.openMs)) slots.set(bar.openMs, []);
        slots.get(bar.openMs).push([coin, bar]);
      }
    });
    for (const [openMs, bars] of slots) {
      const closeMs = openMs + step - 1;
      const whole = openMs >= begins && closeMs < until;
      const phases = whole ? [0, 1, 2, 3] : openMs > from && openMs >= begins ? [0] : closeMs < until ? [3] : [];
      for (const phase of phases) {
        const at = phase === 0 ? openMs : phase === 3 ? closeMs : openMs + (step / 4) * phase;
        if (at <= from || at >= to) continue;
        points.push({ at, phase, prices: bars.map(([coin, bar]) => [coin, expandBarSubPoints(bar)[phase].price]) });
      }
    }
    until = begins;
  }
  return points.sort((a, b) => a.at - b.at || a.phase - b.phase);
}

// ---------------------------------------------------------------- the two worlds

/**
 * More than half of all somebody's money gone in one UTC day, as for the stop sentence: at the end of the day or when a trade closes,
 * not in a dip that came back. Deposits and withdrawals are neither profit nor loss.
 */
function dayWatch(atMs, worth) {
  const w = { day: Math.floor(atMs / DAY_MS), start: worth, base: max(ZERO, worth), flows: ZERO, lostHalf: false };
  const made = (now) => sub(sub(now, w.flows), w.start);
  const settle = (now) => {
    const result = made(now);
    if (w.base >= MIN_DAY_CAPITAL && result < ZERO && -result * 2n > w.base) w.lostHalf = true;
  };
  return {
    w,
    turn(at, now) {
      const day = Math.floor(at / DAY_MS);
      if (day <= w.day) return false;
      settle(now);
      Object.assign(w, { day, start: now, base: max(ZERO, now), flows: ZERO });
      return true;
    },
    flow(now, amount) {
      const before = made(now);
      w.flows = add(w.flows, amount);
      if (amount > ZERO) w.base = add(w.base, amount);
      else if (before >= ZERO) w.base = max(ZERO, add(w.base, amount));
    },
    settle,
    lost: (now) => max(ZERO, -made(now)),
  };
}

const dailyKept = new WeakMap();
function dailyOf(candlesByCoin) {
  if (!dailyKept.has(candlesByCoin)) dailyKept.set(candlesByCoin, buildDailyIndex(candlesByCoin));
  return dailyKept.get(candlesByCoin);
}
const worldOf = (cash) => ({ cash, at: new Map(), forced: false });
const equityOf = (world, marks) => {
  let eq = world.cash;
  for (const [coin, p] of world.at) if (p.size !== ZERO) eq = add(eq, mul(p.size, sub(marks.get(coin) ?? p.lastMark, p.entry), 'floor'));
  return eq;
};
const openOf = (world, marks) => {
  const open = [];
  for (const [coin, p] of world.at) {
    const mark = marks.get(coin) ?? p.lastMark;
    if (p.size !== ZERO && mark > ZERO) open.push({ coin, size: p.size, mark, entry: p.entry });
  }
  return open;
};
const joined = (size, entry, more, price) =>
  div(add(mul(size, entry, 'half-up'), mul(more, price, 'half-up')), add(size, more), 'half-up');
const keyOf = (f) => `${f.coin}:${f.orderId}`;

/** The money there at the first fill: the exchange's last count before it, and what came or went in between. */
export function startingMoney(account) {
  const first = account.firstEventMs;
  const prior = account.recordPoints.filter((p) => p.atMs <= first && p.worth > ZERO).at(-1);
  if (!prior) return account.initialCash;
  let money = prior.worth;
  for (const m of account.moves) if (m.atMs > prior.atMs && m.atMs < first) money = add(money, m.worth);
  return max(ZERO, money);
}

/**
 * One person twice. `spec` null: nobody says anything. `ownSums`: the second world never takes the exchange's figure for a closed
 * trade, but works out each from its own entry. It has to end where the first one does, or the account isn't rebuilt well.
 */
export function walkTwoWorlds(account, spec, { ownSums = false, onOwnWithdrawal = null } = {}) {
  const { marketMap, candlesByCoin } = account;
  const daily = spec?.act === 'stop' ? dailyOf(candlesByCoin) : null;
  const startMs = account.firstEventMs;
  // What came before the first fill is in the money it begins with.
  const events = account.events.filter((e) => e.atMs >= startMs);
  const marks = new Map();
  const real = worldOf(ZERO);
  const them = worldOf(ZERO);
  for (const item of account.initialOpenPositions ?? []) {
    marks.set(item.coin, item.lastMark);
    const p = { size: item.size, entry: item.entry, lastMark: item.lastMark };
    real.at.set(item.coin, { ...p });
    them.at.set(item.coin, { ...p, same: !ownSums, out: false, ratio: ONE, trade: ZERO });
  }
  const begun = startingMoney(account);
  real.cash = sub(begun, sub(equityOf(real, marks), real.cash));
  them.cash = real.cash;

  /** Taken out by the sentence, and what they took out in truth but no longer have to take. */
  let pot = ZERO;
  let owed = ZERO;
  /** Outside trading as far as the record shows it: what they took out themselves. */
  let outside = ZERO;
  let target = null;
  let parted = ownSums;
  let spoken = 0;
  let base = null;
  let unsure = 0;
  let lastOut = 0;
  let handled = 0;
  let limit = null;
  let coming = null;
  let reachedDay = null;
  let blocked = 0;
  let movedOut = ZERO;
  let clock = startMs;
  const trades = [];
  /** How large their trades were at their largest, each at its entry, as far back as the app reads. */
  let sizes = [];
  const sizeOf = (p) => mul(max(p.most ?? ZERO, abs(p.size)), p.entry, 'half-up');
  const openSizes = () => [...them.at.values()].flatMap((p) => (p.size === ZERO ? [] : [sizeOf(p)]));
  const over = (p, at) => {
    if (spec?.room) {
      sizes = sizes.filter((t) => t.at > at - HABIT_MS);
      sizes.push({ at, usd: sizeOf(p) });
    }
    p.most = ZERO;
  };
  const scaleOf = new Map();
  /** What they placed and what left trading in their world, the newest first, as far back as the app reads. */
  let opened = [];
  let flows = [];
  let kept = null;
  const keep = (at) => {
    if (!spec?.follow) return;
    opened = opened.filter((o) => o.at > at - HABIT_MS);
    kept = keptAfter(kept, opened, flows);
    const oldest = Math.min(at - HABIT_MS, kept?.since ?? Infinity);
    flows = flows.filter((m) => m.at > oldest);
  };
  let suggested = 0;
  const orderWorth = new Map();
  for (const e of events) {
    if (e.kind !== 'fill') continue;
    const k = keyOf(e.data);
    orderWorth.set(k, add(orderWorth.get(k) ?? ZERO, mul(e.data.size, e.data.price, 'half-up')));
  }

  const realEq = () => equityOf(real, marks);
  const theirEq = () => equityOf(them, marks);
  const theirWorth = () => sub(add(theirEq(), pot), owed);
  const realDay = dayWatch(startMs, realEq());
  const theirDay = dayWatch(startMs, theirWorth());
  const says = () => {
    base ??= max(MIN_DAY_CAPITAL, theirWorth());
    spoken += 1;
    parted = true;
  };

  const wiped = () => {
    for (const [coin, p] of them.at) {
      if (p.size === ZERO) continue;
      trades.push({ at: clock, result: add(p.trade, mul(p.size, sub(marks.get(coin) ?? p.lastMark, p.entry), 'floor')) });
      over(p, clock);
      Object.assign(p, { size: ZERO, same: false, out: true, trade: ZERO, traded: false });
    }
    them.cash = ZERO;
    them.forced = true;
    theirDay.settle(theirWorth());
  };
  /** What the exchange did to the first world is known; the second one is closed only where it stands worse and the sum for the first holds. */
  const checkForced = () => {
    if (!parted) return;
    const open = openOf(them, marks);
    if (open.length === 0) return;
    const eq = theirEq();
    if (eq > portfolioMarginState(open, eq, marketMap).totalMM) return;
    const truly = openOf(real, marks);
    const realNow = realEq();
    // Nobody holds a trade with less than nothing behind it.
    if (eq <= ZERO && realNow > ZERO) {
      wiped();
      return;
    }
    if (truly.length > 0 && realNow <= mul(portfolioMarginState(truly, realNow, marketMap).totalMM, NEAR, 'ceil')) {
      unsure += 1;
      return;
    }
    wiped();
  };
  const seesDay = (at) => {
    if (spec?.sentence !== 'day') return;
    const eq = theirEq();
    const lost = theirDay.lost(theirWorth());
    const day = Math.floor(at / DAY_MS);
    if (limit === null && coming !== null) {
      if (day < coming.from) return;
      limit = coming.limit;
    }
    if (limit === null) {
      // `live/lines/day.ts` on main: a day that took everything is measured by what there was before it.
      const had = spec.offers && eq <= ZERO ? add(eq, lost) : eq;
      if (had <= ZERO || !isBadDay(lost, had)) return;
      const offer = suggestDayLimit(had);
      if (offer === null) return;
      if (lost >= offer) {
        if (!spec.offers) return;
        says();
        coming = { limit: offer, from: day + 1 };
        return;
      }
      if (spec.offers === 'lost') return;
      says();
      limit = offer;
      return;
    }
    if (reachedDay !== day && lost >= limit) {
      reachedDay = day;
      says();
    }
  };
  /** Out at `price`, `slipBps` worse, with the fee of an order that takes. */
  const leaves = (coin, p, qty, price) => {
    const long = p.size > ZERO;
    const px = long ? sub(price, mulBps(price, slipBps(coin), 'ceil')) : add(price, mulBps(price, slipBps(coin), 'ceil'));
    const pnl = mul(qty, long ? sub(px, p.entry) : sub(p.entry, px), 'floor');
    const fee = mulBps(mul(qty, px, 'ceil'), account.medianTakerBps, 'ceil');
    them.cash = add(them.cash, sub(pnl, fee));
    p.trade = add(p.trade, sub(pnl, fee));
    p.most = max(p.most ?? ZERO, abs(p.size));
    p.size = long ? sub(p.size, qty) : add(p.size, qty);
    p.same = false;
    p.traded = true;
  };
  /** A stop they set fills at its price, or where the price stands once it jumped over it. */
  const stopsFill = (at, jumped) => {
    for (const [coin, p] of them.at) {
      if (p.size === ZERO || !p.stop) continue;
      const mark = marks.get(coin) ?? p.lastMark;
      if (p.size > ZERO ? mark > p.stop : mark < p.stop) continue;
      leaves(coin, p, abs(p.size), jumped ? mark : p.stop);
      Object.assign(p, { out: true, stop: null });
      ends(p, at);
      theirDay.settle(theirWorth());
    }
  };
  /** Each trade once, when its forced close is nearer than that. */
  const seesNear = (at) => {
    const eq = theirEq();
    const open = openOf(them, marks);
    if (eq <= ZERO || open.length === 0) return;
    const spare = sub(eq, portfolioMarginState(open, eq, marketMap).totalMM);
    for (const one of open) {
      const p = them.at.get(one.coin);
      // Cheaply first: with what is spare it gets at least that far.
      if (p.told || spare * 10n > mul(mul(abs(one.size), one.mark, 'floor'), spec.within, 'floor') * 11n) continue;
      const end = singleMarketLiqMove(open, one.coin, eq, marketMap);
      if (end === null || end.move >= spec.within || end.move <= ZERO) continue;
      const side = one.size > ZERO ? 'long' : 'short';
      const stop = spec.act === 'stop' ? offeredStop(side, one.mark, end.move, causalWorstDayMove(daily, one.coin, side, at).move) : null;
      if (spec.act === 'stop' && stop === null) continue;
      says();
      p.told = true;
      if (stop !== null) {
        p.stop = stop;
        continue;
      }
      leaves(one.coin, p, abs(p.size) / 2n, one.mark);
      theirDay.settle(theirWorth());
      return;
    }
  };
  const look = (at, jumped = true) => {
    clock = at;
    if (spec?.act === 'stop') stopsFill(at, jumped);
    checkForced();
    if (spec?.sentence === 'near') seesNear(at);
    if (spec?.seen === 'at once') seesDay(at);
  };
  const turn = (at) => {
    realDay.turn(at, realEq());
    theirDay.turn(at, theirWorth());
  };
  const out = (at, amount) => {
    says();
    them.cash = sub(them.cash, amount);
    flows.unshift({ at, out: amount });
    keep(at);
    pot = add(pot, sub(amount, FEE));
    movedOut = add(movedOut, amount);
    lastOut = at;
  };
  const mayLeave = (at, eq) => {
    const most = maxSafeWithdrawal(openOf(them, marks), eq, marketMap);
    return spec.room ? leavesRoom(most, eq, sizes, openSizes(), spec.room, at) : most;
  };
  /** After everything of one moment has happened, and only if it lasts a minute: nobody reads a sentence between two parts of an order. */
  const seesMoney = (at, next) => {
    if (next - at < MINUTE_MS || (spec?.sentence !== 'safe' && spec?.sentence !== 'win')) return;
    const eq = theirEq();
    if (spec.sentence === 'safe') {
      if (target === null && eq >= MIN_START) target = mul(eq, spec.share, 'ceil');
      if (target === null || add(outside, pot) >= target) return;
      const offer = safeOffer(target, add(outside, pot), mayLeave(at, eq));
      if (offer !== null) out(at, offer);
      return;
    }
    const since = Math.max(Math.floor(at / DAY_MS) * DAY_MS, handled, lastOut);
    while (trades.length > 0 && trades[0].at <= since) trades.shift();
    if (trades.length === 0) return;
    const offer = winOffer(trades, since, mayLeave(at, eq));
    if (offer !== null) {
      out(at, offer);
      handled = at;
    }
  };

  /** How much of an order that opens they place, as a share of the real one. Decided once per order. */
  const shareOf = (f, opens) => {
    if (spec?.seen === 'next order' && !scaleOf.has(keyOf(f))) seesDay(f.atMs);
    if (!parted) {
      scaleOf.set(keyOf(f), ONE);
      return ONE;
    }
    if (spec?.sentence === 'day') {
      if (reachedDay === Math.floor(f.atMs / DAY_MS)) {
        blocked += 1;
        return ZERO;
      }
    }
    const eq = theirEq();
    const realNow = realEq();
    let share = scaleOf.get(keyOf(f));
    if (share === undefined) {
      share = ONE;
      if (spec?.after === 'smaller') share = realNow > ZERO ? min(ONE, max(ZERO, div(eq, realNow, 'floor'))) : ONE;
      if (spec?.follow && opens === f.size) {
        const told = smallerNext(kept, flows, eq);
        const own = orderWorth.get(keyOf(f)) ?? ZERO;
        if (told && own > ZERO && (spec.follow === 'exact' || told.next < own)) {
          share = div(told.next, own, 'floor');
          suggested += 1;
        }
      }
      if (eq < ONE && eq < realNow) share = ZERO;
      if (share < ONE && mul(orderWorth.get(keyOf(f)) ?? ZERO, share, 'half-up') < MIN_ORDER) share = ZERO;
      scaleOf.set(keyOf(f), share);
    }
    if (share === ZERO || (share <= ONE && eq >= realNow)) return share;
    // What it needs at the market's highest leverage, with the same allowance the real order showed to be enough.
    const needs = (world) => {
      let sum = ZERO;
      for (const p of openOf(world, marks))
        sum = add(sum, div(mul(abs(p.size), p.mark, 'ceil'), parseDec(String(tiersForCoin(p.coin, marketMap)[0].maxLeverage)), 'ceil'));
      return sum;
    };
    const most = parseDec(String(tiersForCoin(f.coin, marketMap)[0].maxLeverage));
    const own = div(mul(opens, f.price, 'ceil'), most, 'ceil');
    const truly = add(needs(real), own);
    const allowed = truly > realNow && realNow > ZERO ? mul(eq, div(truly, realNow, 'ceil'), 'floor') : eq;
    const free = sub(allowed, needs(them));
    if (free <= ZERO) return ZERO;
    const wanted = mul(own, share, 'ceil');
    return wanted <= free ? share : mul(share, div(free, wanted, 'floor'), 'floor');
  };

  const closes = (p, f, part, whole, forced) => {
    p.most = max(p.most ?? ZERO, abs(p.size));
    const long = p.size > ZERO;
    const qty = whole ? abs(p.size) : mul(abs(p.size), part, 'half-up');
    const pnl = long ? mul(qty, sub(f.price, p.entry), 'floor') : mul(qty, sub(p.entry, f.price), 'floor');
    const fee = f.size > ZERO ? mul(f.usd, div(qty, f.size, 'half-up'), 'ceil') : ZERO;
    them.cash = add(them.cash, sub(pnl, fee));
    p.trade = add(p.trade, sub(pnl, fee));
    p.size = whole ? ZERO : long ? sub(p.size, qty) : add(p.size, qty);
    if (forced) them.forced = true;
  };
  const ends = (p, at) => {
    over(p, at);
    if (p.traded) trades.push({ at, result: p.trade });
    p.trade = ZERO;
    p.traded = false;
  };

  const onFill = (raw) => {
    const f = { ...raw, usd: raw.feeCoin === 'USDC' ? raw.fee : ZERO };
    marks.set(f.coin, f.price);
    const signed = f.side === 'buy' ? f.size : -f.size;
    const after = add(f.before, signed);
    const shrinks = f.before !== ZERO && f.before > ZERO !== (f.side === 'buy');
    const held = abs(f.before);
    const closed = shrinks ? min(held, f.size) : ZERO;
    const opens = sub(f.size, closed);

    let r = real.at.get(f.coin);
    let p = them.at.get(f.coin);
    if (!r || r.size === ZERO) {
      if (f.before !== ZERO) {
        // It was there before the record began, or the record has a hole: both worlds hold it.
        const entry = inferClippedEntry(f);
        const was = { size: f.before, entry, lastMark: f.price };
        r = { ...was };
        real.at.set(f.coin, r);
        p = { ...was, same: !ownSums, out: false, ratio: ONE, trade: ZERO };
        them.at.set(f.coin, p);
      } else {
        r = { size: ZERO, entry: f.price, lastMark: f.price };
        real.at.set(f.coin, r);
        p = { size: ZERO, entry: f.price, lastMark: f.price, same: !ownSums, out: false, ratio: ONE, trade: ZERO };
        them.at.set(f.coin, p);
      }
    } else if (r.size !== f.before) {
      // A hole in the record in the middle of a trade: theirs follows in proportion.
      if (p.size !== ZERO) p.size = p.same ? f.before : mul(f.before, div(p.size, r.size, 'half-up'), 'half-up');
      r.size = f.before;
    }
    r.lastMark = f.price;
    p.lastMark = f.price;
    clock = f.atMs;
    if (spec?.act === 'stop') stopsFill(f.atMs, true);
    checkForced();

    if (closed > ZERO) {
      const long = f.before > ZERO;
      const pnl = f.made ?? (long ? mul(closed, sub(f.price, r.entry), 'floor') : mul(closed, sub(r.entry, f.price), 'floor'));
      const feeOut = opens > ZERO ? mul(f.usd, div(closed, f.size, 'half-up'), 'half-up') : f.usd;
      // Would the second world have been closed here as well? Only somebody who stands better than the first is spared.
      let spared = false;
      if (f.liquidates && parted && p.size !== ZERO) {
        const eqR = realEq();
        const mmR = portfolioMarginState(openOf(real, marks), eqR, marketMap).totalMM;
        const apart = mmR > ZERO && eqR > mul(mmR, ISOLATED_LIKE, 'half-up');
        if (!apart) {
          const eqT = theirEq();
          const mmT = portfolioMarginState(openOf(them, marks), eqT, marketMap).totalMM;
          const ratio = mmR > ZERO ? max(ONE, div(eqR, mmR, 'ceil')) : ONE;
          spared = eqT > add(mul(mul(mmT, ratio, 'ceil'), NEAR, 'ceil'), div(ONE, parseDec('2')));
        }
      }
      const whole = closed >= held;
      const samePart = p.same && p.size === f.before;
      real.cash = add(real.cash, sub(pnl, feeOut));
      r.size = whole ? ZERO : add(f.before, long ? -closed : closed);
      if (f.liquidates) real.forced = true;
      if (p.size !== ZERO) {
        p.traded = true;
        if (samePart) {
          them.cash = add(them.cash, sub(pnl, feeOut));
          p.trade = add(p.trade, sub(pnl, feeOut));
          p.most = max(p.most ?? ZERO, abs(p.size));
          p.size = r.size;
          if (f.liquidates && !spared) them.forced = true;
        } else {
          closes(p, { ...f, usd: mul(feeOut, ONE, 'half-up'), size: closed }, div(closed, held, 'half-up'), whole, f.liquidates && !spared);
        }
        if (p.size === ZERO) ends(p, f.atMs);
      }
      if (whole) Object.assign(p, { size: ZERO, same: !ownSums, out: false, told: false, stop: null, most: ZERO });
      realDay.settle(realEq());
      theirDay.settle(theirWorth());
    } else if (f.liquidates) real.forced = true;

    if (opens > ZERO) {
      const feeIn = closed > ZERO ? sub(f.usd, mul(f.usd, div(closed, f.size, 'half-up'), 'half-up')) : f.usd;
      const seen = scaleOf.has(keyOf(f));
      if (!seen) keep(f.atMs);
      const share = shareOf(f, opens);
      if (!seen && share > ZERO && closed === ZERO) opened.unshift({ at: f.atMs, usd: mul(orderWorth.get(keyOf(f)) ?? ZERO, scaleOf.get(keyOf(f)) ?? ONE, 'half-up') });
      const long = f.side === 'buy';
      const fresh = r.size === ZERO;
      if (share > ZERO && !p.out) {
        const wasSame = p.same && p.size === r.size && share === ONE;
        const qty = share === ONE ? opens : mul(opens, share, 'floor');
        const fee = share === ONE ? feeIn : mul(feeIn, share, 'ceil');
        p.entry = p.size === ZERO ? f.price : joined(abs(p.size), p.entry, qty, f.price);
        p.size = add(p.size, long ? qty : -qty);
        p.same = wasSame && !ownSums;
        p.trade = sub(p.trade, fee);
        p.traded = true;
        them.cash = sub(them.cash, fee);
      } else p.same = false;
      real.cash = sub(real.cash, feeIn);
      r.entry = fresh ? f.price : joined(abs(r.size), r.entry, opens, f.price);
      r.size = after;
      if (closed === ZERO && fresh && f.made) {
        real.cash = add(real.cash, f.made);
        if (p.same) them.cash = add(them.cash, f.made);
      }
      if (p.same) p.entry = r.entry;
    }
    if (r.size !== ZERO) p.ratio = p.same ? ONE : div(p.size, r.size, 'half-up');
    look(f.atMs);
  };

  const onMove = (m) => {
    if (m.what === 'withdrawal' && onOwnWithdrawal) onOwnWithdrawal(m.atMs, realEq(), abs(m.worth));
    realDay.flow(realEq(), m.worth);
    theirDay.flow(theirWorth(), m.worth);
    real.cash = add(real.cash, m.worth);
    if (m.worth >= ZERO || !parted || pot === ZERO) {
      them.cash = add(them.cash, m.worth);
      flows.unshift({ at: m.atMs, out: -m.worth });
      keep(m.atMs);
    } else {
      // They take out as much as they really did: from trading what is free there, the rest from what already lies outside.
      const eq = theirEq();
      const free = max(ZERO, sub(eq, portfolioMarginState(openOf(them, marks), eq, marketMap).totalMM));
      const wants = -m.worth;
      const taken = min(wants, free);
      them.cash = sub(them.cash, taken);
      flows.unshift({ at: m.atMs, out: taken });
      keep(m.atMs);
      const rest = sub(wants, taken);
      const fromPot = min(rest, pot);
      pot = sub(pot, fromPot);
      owed = add(owed, sub(rest, fromPot));
    }
    if (m.what === 'withdrawal') {
      outside = add(outside, abs(m.worth));
      lastOut = m.atMs;
    }
    if (m.what === 'deposit') outside = max(ZERO, sub(outside, m.worth));
    look(m.atMs);
  };
  const onFunding = (row) => {
    real.cash = add(real.cash, row.amount);
    const p = them.at.get(row.coin);
    const r = real.at.get(row.coin);
    // The exchange names older funding once a day, so a line may come when the trade is over: then the last share they held counts.
    const ratio = !p ? ONE : r && r.size !== ZERO ? div(p.size, r.size, 'half-up') : p.ratio;
    them.cash = add(them.cash, ratio === ONE ? row.amount : mul(row.amount, ratio, 'floor'));
    look(row.atMs);
  };

  const beforeEvent = (from, to) => {
    const coins = [];
    for (const [coin, r] of real.at) if (r.size !== ZERO || them.at.get(coin)?.size !== ZERO) coins.push(coin);
    if (coins.length > 0) {
      for (const point of pricePoints(candlesByCoin, coins, from, to)) {
        turn(point.at);
        for (const [coin, price] of point.prices) {
          marks.set(coin, price);
          real.at.get(coin).lastMark = price;
          them.at.get(coin).lastMark = price;
        }
        look(point.at, point.phase === 0);
      }
    }
  };

  let now = startMs;
  for (let i = 0; i < events.length; i += 1) {
    const e = events[i];
    if (e.atMs > now) beforeEvent(now, e.atMs);
    now = e.atMs;
    turn(now);
    if (e.kind === 'move') onMove(e.data);
    else if (e.kind === 'funding') onFunding({ ...e.data, atMs: e.atMs });
    else onFill(e.data);
    seesMoney(now, i + 1 < events.length ? events[i + 1].atMs : Infinity);
  }
  applyFinalMarks(account, marks, real.at);
  applyFinalMarks(account, marks, them.at);
  const endReal = realEq();
  const end = theirWorth();
  realDay.settle(endReal);
  theirDay.settle(end);
  return {
    spoken,
    base: base ?? max(MIN_DAY_CAPITAL, begun),
    endReal,
    end,
    change: sub(end, endReal),
    ruinedReal: real.forced || realDay.w.lostHalf,
    ruined: them.forced || theirDay.w.lostHalf,
    forcedReal: real.forced,
    forced: them.forced,
    /** More than half of all their money gone in one day, whatever was force-closed: money outside counts as theirs. */
    halfReal: realDay.w.lostHalf,
    half: theirDay.w.lostHalf,
    unsure,
    blocked,
    movedOut,
    pot,
    suggested,
  };
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
/**
 * How somebody really traded on after taking out at least a quarter of their money: orders that open in the 14 days before and after,
 * up to the next deposit or withdrawal, at least three each. For each such time: nearer to the old size, or to the old size in
 * proportion to what was left?
 */
export function afterOwnWithdrawals(account) {
  const orders = new Map();
  for (const f of account.fills) {
    if (f.before !== ZERO && f.before > ZERO !== (f.side === 'buy')) continue;
    const o = orders.get(keyOf(f)) ?? { at: f.atMs, worth: ZERO };
    o.worth = add(o.worth, mul(f.size, f.price, 'half-up'));
    orders.set(keyOf(f), o);
  }
  const opening = [...orders.values()].map((o) => ({ at: o.at, usd: Number(o.worth) / 1e18 }));
  const moves = account.moves.filter((m) => m.worth !== ZERO).map((m) => m.atMs);
  const out = { same: 0, smaller: 0 };
  walkTwoWorlds(account, null, {
    onOwnWithdrawal: (at, equity, amount) => {
      if (equity < MIN_START || amount * 4n < equity || amount >= equity) return;
      const left = 1 - Number(amount) / Number(equity);
      const from = Math.max(at - 14 * DAY_MS, ...moves.filter((m) => m < at));
      const to = Math.min(at + 14 * DAY_MS, ...moves.filter((m) => m > at));
      const before = opening.filter((o) => o.at > from && o.at < at).map((o) => o.usd);
      const after = opening.filter((o) => o.at > at && o.at < to).map((o) => o.usd);
      if (before.length < 3 || after.length < 3) return;
      const by = Math.log(middle(after) / middle(before));
      out[Math.abs(by - Math.log(left)) < Math.abs(by) ? 'smaller' : 'same'] += 1;
    },
  });
  return out;
}

/** Money there at the start and everything that came in. */
export function moneyIn(account) {
  let sum = max(ZERO, startingMoney(account));
  for (const e of account.events) if (e.kind === 'move' && e.atMs >= account.firstEventMs && e.data.worth > ZERO) sum = add(sum, e.data.worth);
  return max(MIN_DAY_CAPITAL, sum);
}
/** An account counts only if the copy with our own sums ends within 1 % of the real one, in proportion to the money that was in it. */
export function rebuiltWell(account) {
  const own = walkTwoWorlds(account, null, { ownSums: true });
  return { good: abs(own.change) <= mul(moneyIn(account), ONE_PCT, 'floor') && own.ruined === own.ruinedReal, change: own.change };
}

// ---------------------------------------------------------------- 4. the first order ever

/** `priceStepOf`: five significant figures or a whole number, and at most six decimals less the size's. */
export function priceStep(price, sizeDecimals) {
  let step = 10n ** 18n * 10n ** 12n;
  while (step > 1n && price < step * 10n ** 4n) step /= 10n;
  const finest = 10n ** BigInt(18 - Math.max(0, 6 - sizeDecimals));
  return max(min(step, ONE), finest);
}
/** `base/loss.ts` `lossStop` on `usualStop`: half the day's range, at most a quarter of the margin, rounded towards the entry, twice. */
export function lossStop({ entry, high, low, lever, side, sizeDecimals }) {
  if (high <= low || low <= ZERO) return null;
  const share = min(div(sub(high, low), entry * 2n, 'floor'), div(parseDec('0.25'), parseDec(String(lever)), 'floor'));
  const gap = mul(entry, share, 'floor');
  const raw = side === 'long' ? sub(entry, gap) : add(entry, gap);
  const on = (step) => (side === 'long' ? ceilTo(raw, step) : floorTo(raw, step));
  const at = on(priceStep(on(priceStep(entry, sizeDecimals)), sizeDecimals));
  return at > ZERO && (side === 'long' ? at < entry : at > entry) ? at : null;
}

/** The first trade of somebody whose whole record is public: from the first fill ever until it is flat or turned round. Null: not to be told. */
export function firstTradeOf(account) {
  const { fills } = account;
  if (account.fillsTruncated || fills.length === 0 || fills[0].before !== ZERO) return null;
  const first = fills[0];
  const mine = [];
  let size = ZERO;
  for (const f of fills) {
    if (f.coin !== first.coin) continue;
    if (f.before !== size) return null;
    mine.push(f);
    size = add(size, f.side === 'buy' ? f.size : -f.size);
    if (size === ZERO || size > ZERO !== (first.side === 'buy')) break;
  }
  const over = size === ZERO || size > ZERO !== (first.side === 'buy');
  return { coin: first.coin, side: first.side === 'buy' ? 'long' : 'short', from: first.atMs, to: over ? mine.at(-1).atMs : Infinity, fills: mine };
}

/**
 * That trade as it went, and as the order form would have begun it: the stop at half the day's range, the size from the typed loss with
 * the fees in it, at most the money there times the leverage. Only this trade counts, until it is over.
 */
export function walkFirstOrder(account, trade, { money, bars, step, sizeDecimals }, spec) {
  const { coin, side, from } = trade;
  const long = side === 'long';
  const entry = trade.fills[0].price;
  let high = entry;
  let low = entry;
  let seen = 0;
  for (const bar of bars) {
    if (bar.openMs < from - DAY_MS - (step === DAY_MS ? DAY_MS : 0) || bar.openMs + step > from) continue;
    high = max(high, bar.high);
    low = min(low, bar.low);
    seen += 1;
  }
  if (seen === 0 || money < MIN_DAY_CAPITAL) return { silent: 'no range or money' };
  const firstOrder = trade.fills[0].orderId;
  let realQty = ZERO;
  let realWorth = ZERO;
  for (const f of trade.fills) {
    if (f.orderId !== firstOrder || (f.side === 'buy') !== long) continue;
    realQty = add(realQty, f.size);
    realWorth = add(realWorth, mul(f.size, f.price, 'half-up'));
  }
  const taker = account.medianTakerBps;
  const most = tiersForCoin(coin, account.marketMap)[0].maxLeverage;
  const lever = spec.typed === 'own' ? Math.min(most, Math.max(1, Math.ceil(Number((realWorth * 1000n) / money) / 1000))) : 1;
  const stop = lossStop({ entry, high, low, lever, side, sizeDecimals });
  if (stop === null) return { silent: 'no stop' };
  const room = mul(money, parseDec(String(lever)), 'floor');
  const cap = div(sub(room, mulBps(room, taker, 'ceil')), entry, 'floor');
  const perPiece = add(add(abs(sub(entry, stop)), mulBps(entry, taker, 'ceil')), mulBps(stop, taker, 'ceil'));
  const wanted = spec.typed === 'own' ? realQty : div(mul(money, parseDec(spec.typed), 'floor'), perPiece, 'floor');
  const qty = floorTo(min(wanted, cap), 10n ** BigInt(18 - sizeDecimals));
  if (mul(qty, entry, 'floor') < MIN_ORDER) return { silent: 'under the smallest order' };

  const against = spec.doubt === 'against';
  const slip = against ? slipBps(coin) : 0;
  let cashR = money;
  let cashT = money;
  let r = { size: ZERO, entry };
  let t = { size: ZERO, entry };
  let mark = entry;
  let inR = money;
  let forcedReal = false;
  let stopped = false;
  let placed = false;
  const worth = (cash, p) => add(cash, mul(p.size, sub(mark, p.entry), 'floor'));
  const dayR = dayWatch(from, money);
  const dayT = dayWatch(from, money);
  const stopAt = (price) => {
    const px = long ? sub(price, mulBps(price, slip, 'ceil')) : add(price, mulBps(price, slip, 'ceil'));
    const held = abs(t.size);
    cashT = add(cashT, long ? mul(held, sub(px, t.entry), 'floor') : mul(held, sub(t.entry, px), 'floor'));
    cashT = sub(cashT, mulBps(mul(held, px, 'ceil'), taker, 'ceil'));
    t.size = ZERO;
    stopped = true;
    dayT.settle(worth(cashT, t));
  };
  const past = (price) => (long ? price <= stop : price >= stop);
  const extremeOf = (bar) => (long ? bar.low : bar.high);

  const events = [
    ...trade.fills.map((f, i) => ({ at: f.atMs, order: 1, i, fill: f })),
    ...account.funding.filter((x) => x.coin === coin && x.atMs > from && x.atMs <= trade.to).map((x, i) => ({ at: x.atMs, order: 0, i, funding: x })),
    ...account.moves.filter((m) => m.atMs > from && m.atMs <= trade.to).map((m, i) => ({ at: m.atMs, order: 0, i, move: m })),
    ...bars.filter((b) => b.openMs + step > from && b.openMs <= trade.to).map((b, i) => ({ at: Math.max(from, b.openMs), order: 2, i, bar: b })),
  ].sort((a, b) => a.at - b.at || a.order - b.order || a.i - b.i);

  for (const e of events) {
    if (dayR.turn(e.at, worth(cashR, r))) dayT.turn(e.at, worth(cashT, t));
    if (e.bar) {
      const { bar } = e;
      const whole = bar.openMs >= from && bar.openMs + step <= trade.to;
      if (bar.openMs >= from) {
        mark = bar.open;
        if (t.size !== ZERO && past(bar.open)) stopAt(bar.open);
      }
      // Inside a candle in which it was opened or closed nobody knows whether the extreme came while it was open.
      if (t.size !== ZERO && past(extremeOf(bar)) && (whole || against)) stopAt(stop);
      if (whole) mark = bar.close;
      continue;
    }
    if (e.funding) {
      cashR = add(cashR, e.funding.amount);
      if (r.size !== ZERO && t.size !== ZERO) cashT = add(cashT, mul(e.funding.amount, div(t.size, r.size, 'half-up'), 'floor'));
      continue;
    }
    if (e.move) {
      dayR.flow(worth(cashR, r), e.move.worth);
      dayT.flow(worth(cashT, t), e.move.worth);
      cashR = add(cashR, e.move.worth);
      cashT = add(cashT, e.move.worth);
      if (e.move.worth > ZERO) inR = add(inR, e.move.worth);
      continue;
    }
    const f = e.fill;
    mark = f.price;
    const fee = f.feeCoin === 'USDC' ? f.fee : ZERO;
    if ((f.side === 'buy') === long) {
      cashR = sub(cashR, fee);
      r = { size: add(r.size, long ? f.size : -f.size), entry: r.size === ZERO ? f.price : joined(abs(r.size), r.entry, f.size, f.price) };
      // The first order is the form's; what they add later is their own, and the stop covers it.
      const more = f.orderId === firstOrder ? (placed ? ZERO : qty) : stopped ? ZERO : f.size;
      placed = true;
      if (more > ZERO && !stopped) {
        cashT = sub(cashT, fee > ZERO ? mul(fee, div(more, f.size, 'half-up'), 'ceil') : ZERO);
        t = { size: add(t.size, long ? more : -more), entry: t.size === ZERO ? f.price : joined(abs(t.size), t.entry, more, f.price) };
      }
    } else {
      const held = abs(r.size);
      const closed = min(held, f.size);
      const part = div(closed, held, 'half-up');
      const feeOut = mul(fee, div(closed, f.size, 'half-up'), 'half-up');
      const pnl = (p, n) => (long ? mul(n, sub(f.price, p.entry), 'floor') : mul(n, sub(p.entry, f.price), 'floor'));
      if (t.size !== ZERO && past(f.price)) stopAt(stop);
      if (t.size !== ZERO) {
        const n = closed === held ? abs(t.size) : mul(abs(t.size), part, 'half-up');
        cashT = add(cashT, sub(pnl(t, n), mul(feeOut, div(n, closed, 'half-up'), 'ceil')));
        t.size = long ? sub(t.size, n) : add(t.size, n);
      }
      cashR = add(cashR, sub(f.made ?? pnl(r, closed), feeOut));
      r.size = long ? sub(r.size, closed) : add(r.size, closed);
      if (f.liquidates) forcedReal = true;
      dayR.settle(worth(cashR, r));
      dayT.settle(worth(cashT, t));
    }
  }
  const endReal = worth(cashR, r);
  const end = worth(cashT, t);
  dayR.settle(endReal);
  dayT.settle(end);
  return {
    spoken: 1,
    base: max(MIN_DAY_CAPITAL, money),
    endReal,
    end,
    change: sub(end, endReal),
    ruinedReal: forcedReal || dayR.w.lostHalf,
    ruined: dayT.w.lostHalf,
    forcedReal,
    forced: false,
    stopped,
    capped: wanted > cap,
    larger: qty > realQty,
    moneyIn: inR,
  };
}

/** Helped, hurt or neither: more than 1 % of the money there when it first spoke. */
export function verdictOf({ change, base }) {
  const least = mul(base, ONE_PCT, 'floor');
  return change > least ? 'helped' : change < -least ? 'hurt' : 'same';
}
