/**
 * A trader's last three months, traded again on the play-money exchange's own engine (`packages/venue-practice`): the real market's
 * public candles are its clock, and every fill, fee, funding hour and balance is the engine's answer to an order that was signed and sent.
 * Nothing is written into an account beside it. What is chosen here is only what a person chooses: which market, which side, how much,
 * where the stop stands and when to leave. The choosing knows how the candles go on, so the account ends about where it is asked to.
 */
export const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const LENGTHS = [
  ['1m', MINUTE],
  ['5m', 5 * MINUTE],
  ['15m', 15 * MINUTE],
  ['1h', HOUR],
];
const FIGURES = 5;

/** The same run for the same seed. */
export function dice(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    between: (a, b) => a + next() * (b - a),
    pick: (from) => from[Math.floor(next() * from.length)],
    chance: (p) => next() < p,
  };
}

/** One market's past: the finest candles there are for each moment. Inside a candle the price goes from its open by its low and its high to its close. */
export class Past {
  constructor({ candles, funding }, { szDecimals }) {
    this.decimals = 6 - szDecimals;
    this.lots = szDecimals;
    this.sets = LENGTHS.map(([name, ms]) => ({
      ms,
      list: (candles[name] ?? []).map(([t, o, h, l, c, v]) => ({
        t,
        o: Number(o),
        h: Number(h),
        l: Number(l),
        c: Number(c),
        v: Number(v),
      })),
    })).filter((s) => s.list.length > 0);
    this.funding = funding;
    this.from = Math.min(...this.sets.map((s) => s.list[0].t));
    // The finest candles say how far it goes: an hour's candle that is still being traded ends in the future.
    this.until = this.sets[0].list.at(-1).t + this.sets[0].ms;
  }
  candleAt(t) {
    for (const { ms, list } of this.sets) {
      if (t < list[0].t || t >= list.at(-1).t + ms) continue;
      let lo = 0,
        hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid].t <= t) lo = mid;
        else hi = mid - 1;
      }
      if (t < list[lo].t + ms) return { c: list[lo], ms };
    }
    return null;
  }
  knots({ c, ms }) {
    const [first, second] = c.c >= c.o ? [c.l, c.h] : [c.h, c.l];
    return [
      [c.t, c.o],
      [c.t + ms / 3, first],
      [c.t + (2 * ms) / 3, second],
      [c.t + ms, c.c],
    ];
  }
  at(t) {
    const found = this.candleAt(t);
    if (!found) {
      const c = this.sets.map((s) => ({ end: s.list.at(-1).t + s.ms, c: s.list.at(-1).c })).sort((a, b) => b.end - a.end)[0];
      return t >= c.end ? c.c : null;
    }
    const k = this.knots(found),
      i = Math.min(2, Math.floor(((t - found.c.t) / found.ms) * 3));
    return k[i][1] + ((k[i + 1][1] - k[i][1]) * (t - k[i][0])) / (k[i + 1][0] - k[i][0]);
  }
  /** Where the price turned after `from`, up to and with `to`. */
  way(from, to) {
    const out = [];
    for (let t = from; t < to;) {
      const found = this.candleAt(t);
      if (!found) break;
      for (const [at, price] of this.knots(found).slice(1)) if (at > from && at < to) out.push([Math.round(at), price]);
      t = found.c.t + found.ms;
    }
    out.push([to, this.at(to)]);
    return out;
  }
  /** What a usual hour moves, as a share of the price: the mean of the last day's hours. */
  swing(t) {
    const list = this.sets.at(-1).list.filter((c) => c.t < t && c.t >= t - DAY);
    return list.length ? list.reduce((a, c) => a + (c.h - c.l) / c.o, 0) / list.length : 0.01;
  }
  /** About what is on offer near the price: a small part of what the market trades in five minutes. */
  offer(t, price) {
    const found = this.candleAt(t);
    return Math.max(found ? (found.c.v * 5 * MINUTE * 0.04) / found.ms : 0, 20 / 10 ** this.lots, 400 / price);
  }
  digits(price) {
    return Math.max(0, Math.min(this.decimals, FIGURES - 1 - Math.floor(Math.log10(price))));
  }
  tick(price) {
    return 10 ** -this.digits(price);
  }
  /** A price the market takes, in its own words. */
  price(price) {
    return price.toFixed(this.digits(price));
  }
  size(amount) {
    const k = 10 ** this.lots;
    return (Math.floor(amount * k + 1e-9) / k).toFixed(this.lots);
  }
}

/** What a trade would have come to: the first of its stop, its target and its end. The stop is asked first, so nothing is promised. */
export function foresee(past, { side, from, until, stop, target }) {
  const d = side === 'buy' ? 1 : -1,
    entry = past.at(from);
  let best = entry,
    worst = entry;
  for (const [at, price] of past.way(from, until)) {
    if (d * (price - worst) < 0) worst = price;
    if (d * (price - best) > 0) best = price;
    if (stop !== null && d * (price - stop) <= 0) return { how: 'stop', at, price: stop, best, worst };
    if (target !== null && d * (price - target) >= 0) return { how: 'target', at, price: target, best, worst };
  }
  return { how: 'hand', at: until, price: past.at(until), best, worst };
}

/**
 * Lives one account from `from` to `until` and leaves it in `store`. `modules` are the packages' own builds, given by the caller.
 * `steps` are things that happen beside the trading (`{ at, run(venue, by) }`), each called when the clock gets there. What they bring in or
 * take out lies aside: it isn't what the trader trades with.
 */
export async function live({
  modules,
  store,
  wallet,
  coins,
  pasts,
  from,
  until,
  seed,
  start,
  goal,
  desk,
  waiting,
  steps = [],
  appEnv,
  betaPosture = null,
  chainId,
  deposit = null,
  say = () => {},
}) {
  const { PracticeVenue, PRACTICE_VENUE_ID, parseAmount, formatAmount } = modules;
  const { between, pick, chance } = dice(seed);
  const time = { now: from },
    warnings = [];
  const account = { venueId: PRACTICE_VENUE_ID, owner: wallet.address, subAccount: null },
    signer = { role: 'owner', address: wallet.address };
  class Replay extends PracticeVenue {
    // This offline history has no customer withdrawal or bank. Reproduce its original margin rules.
    get protectsWithdrawals() {
      return false;
    }
    get mine() {
      return this.accountOf(wallet.address);
    }
    get worth() {
      return Number(formatAmount(this.risk(this.mine).equity));
    }
  }
  const history = {
    fundingHistory: async ({ coin, startMs }) => {
      const list = pasts.get(coin).funding;
      let i = list.length;
      while (i > 0 && list[i - 1][0] >= startMs) i--;
      return list
        .slice(i)
        .filter(([t]) => t <= time.now)
        .map(([timeMs, rate]) => ({ timeMs, rate, premium: null }));
    },
    candles: async ({ coin, startMs, endMs }) =>
      pasts
        .get(coin)
        .sets.at(-1)
        .list.filter((c) => c.t >= startMs && c.t <= endMs)
        .map((c) => ({ openMs: c.t, open: String(c.o), high: String(c.h), low: String(c.l), close: String(c.c), volume: String(c.v) })),
    wideBook: async () => {
      throw new Error('nobody looks while a past is lived again');
    },
  };
  const venue = new Replay({
    id: PRACTICE_VENUE_ID,
    displayName: 'Practice',
    appEnv,
    betaPosture,
    chainId,
    deposit,
    clock: () => new Date(time.now),
    store,
    markets: coins,
    history,
    start: parseAmount(start),
    warn: (m) => warnings.push(m),
  });
  const a = parseAmount,
    symbolOf = (coin) => `${coin}-PERP`,
    coinOf = (symbol) => symbol.slice(0, -5);
  let sent = 0,
    refused = 0,
    keys = 0;
  const run = `life:${store.epoch}`,
    key = () => `${run}:${++keys}`;

  // ---- the market, shown to the engine as the live one shows it
  const last = new Map();
  /** A book around the price: one step to each side, and behind it what a market this busy has on offer. */
  function show(coin, price) {
    const past = pasts.get(coin),
      tick = past.tick(price),
      some = past.offer(time.now, price);
    const level = (d) => (n) => ({ px: past.price(price + d * tick * n), sz: past.size(some * n * n) });
    venue.onBook({ coin, timeMs: time.now, bids: [1, 2, 3, 5, 8, 13].map(level(-1)), asks: [1, 2, 3, 5, 8, 13].map(level(1)) });
    const text = past.price(price);
    venue.onPrices({
      coin,
      mark: text,
      oracle: text,
      dayOpen: null,
      funding: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
    last.set(coin, price);
  }
  const showNow = (coin) => show(coin, pasts.get(coin).at(time.now));
  const n = (amount) => Number(formatAmount(amount));
  /** The prices between two of ours at which something of the account happens: they are shown too, so a stop goes off at its price and not at the next one. */
  function onTheWay(coin, was, will) {
    const past = pasts.get(coin),
      up = will > was,
      out = [];
    for (const { order } of venue.mine.orders.values()) {
      if (order.symbol !== symbolOf(coin)) continue;
      const waits = order.trigger?.state === 'waiting',
        p = n(waits ? order.trigger.price : order.price) + (waits ? 0 : (order.side === 'buy' ? -1 : 1) * past.tick(was));
      if (up ? p > was && p < will : p < was && p > will) out.push(p);
    }
    return out.sort((x, y) => (up ? x - y : y - x));
  }
  const inUse = () => new Set([...venue.mine.positions.keys(), ...[...venue.mine.orders.values()].map((o) => o.order.symbol)].map(coinOf));
  async function goTo(to) {
    const t0 = time.now,
      events = [];
    for (const coin of inUse()) {
      if (!last.has(coin)) showNow(coin);
      for (const [at, price] of pasts.get(coin).way(t0, to)) events.push({ at, coin, price });
    }
    events.sort((x, y) => x.at - y.at);
    for (const { at, coin, price } of events) {
      const was = last.get(coin),
        stops = onTheWay(coin, was, price),
        begun = time.now;
      stops.forEach((p, i) => {
        time.now = Math.max(time.now, Math.round(begun + ((at - begun) * (i + 1)) / (stops.length + 1)));
        show(coin, p);
      });
      time.now = Math.max(time.now, at);
      show(coin, price);
    }
    time.now = to;
    for (const coin of inUse()) show(coin, last.get(coin) ?? pasts.get(coin).at(to));
    venue.tick();
    if (venue.mine.owed.length > 0) await venue.settleFunding();
  }

  // ---- what the person sends
  async function send(intent) {
    try {
      const prepared = await venue.prepare(account, signer, intent),
        signature = await wallet.signTypedData(prepared.typedData);
      const out = await venue.submit(prepared, { digest: prepared.digest, signature, signedBy: wallet.address });
      if (!out.definite || !out.accepted) {
        refused += 1;
        say(`refused at ${new Date(time.now).toISOString()}: ${out.refusal?.detail ?? out.reason}`);
        return null;
      }
      sent += 1;
      return out;
    } catch (error) {
      if (error?.name !== 'VenueRefusalError') throw error;
      refused += 1;
      say(`refused at ${new Date(time.now).toISOString()}: ${error.message}`);
      return null;
    }
  }
  const order = (coin, side, size, more) => ({
    kind: 'place_order',
    symbol: symbolOf(coin),
    side,
    type: 'limit',
    timeInForce: 'GTC',
    amount: a(size),
    reduceOnly: false,
    clientOrderKey: key(),
    builderFee: null,
    ...more,
  });
  const other = (side) => (side === 'buy' ? 'sell' : 'buy');
  /** At the market, but never worse than this far from the price. */
  const worst = (coin, side, price, share = 0.05) => a(pasts.get(coin).price(price * (side === 'buy' ? 1 + share : 1 - share)));
  const atMarket = (coin, side, size, more = {}) =>
    order(coin, side, size, { type: 'market', timeInForce: 'IOC', price: worst(coin, side, last.get(coin)), ...more });
  const exit = (coin, side, size, role, price, parent) =>
    order(coin, side, size, {
      type: 'market',
      timeInForce: 'IOC',
      price: worst(coin, side, price, 0.08),
      reduceOnly: true,
      trigger: { price: a(pasts.get(coin).price(price)), source: 'mark', role },
      ...(parent ? { parentClientOrderKey: parent } : {}),
    });
  const levs = new Map();
  async function lever(coin, x, mode = 'cross') {
    if (levs.get(coin) === `${x}${mode}` || venue.mine.positions.has(symbolOf(coin))) return;
    if (await send({ kind: 'update_leverage', symbol: symbolOf(coin), leverageBps: x * 10_000, marginMode: mode }))
      levs.set(coin, `${x}${mode}`);
  }
  /** An entry with its stop and its target in one signature, as the desk sends it. */
  async function enter(coin, side, size, { stop = null, target = null, limit = null }) {
    showNow(coin);
    const entry = limit === null ? atMarket(coin, side, size) : order(coin, side, size, { price: a(pasts.get(coin).price(limit)) });
    const exits = [
      ['stop_loss', stop],
      ['take_profit', target],
    ]
      .filter(([, p]) => p !== null)
      .map(([role, p]) => exit(coin, other(side), size, role, p, entry.clientOrderKey));
    const out = await send(exits.length ? { kind: 'place_orders', actionKey: key(), orders: [entry, ...exits] } : entry);
    return (
      out && {
        entry: entry.clientOrderKey,
        ids: out.legs?.map((l) => l.order?.venueClientOrderId ?? null) ?? [out.order?.venueClientOrderId ?? null],
      }
    );
  }
  const held = (coin) => venue.mine.positions.get(symbolOf(coin))?.size ?? 0n;
  const heldNumber = (coin) => Math.abs(n(held(coin)));
  const stands = (id) => id !== null && venue.mine.orders.has(id);
  async function leave(coin, share = 1) {
    showNow(coin);
    const has = held(coin),
      whole = heldNumber(coin),
      size = pasts.get(coin).size(whole * share);
    if (has === 0n || Number(size) === 0) return null;
    return send(atMarket(coin, has > 0n ? 'sell' : 'buy', size, { reduceOnly: true }));
  }
  const moveStop = (coin, id, price, side) =>
    send({
      kind: 'move_trigger',
      symbol: symbolOf(coin),
      venueClientOrderId: id,
      triggerPrice: a(pasts.get(coin).price(price)),
      price: worst(coin, other(side), price, 0.08),
    });
  const drop = (coin, ids) =>
    send({ kind: 'cancel_orders', orders: ids.map((venueClientOrderId) => ({ symbol: symbolOf(coin), venueClientOrderId })) });

  // ---- the days
  const days = Math.ceil((until - from) / DAY),
    results = Array.from({ length: days }, () =>
      chance(0.13) ? between(-0.026, -0.012) : chance(0.35) ? between(-0.009, -0.001) : between(0.001, 0.017),
    );
  const outside = Number(start);
  let aside = 0,
    trips = [],
    waits = [],
    pending = [...steps].sort((x, y) => x.at - y.at);
  const begin = Number(start) > 0 ? Number(start) : 25_000,
    sum = results.reduce((x, r) => x + r, 0),
    fix = (goal / begin - 1 - sum) / days;
  const wanted = (t) => {
    const d = (t - from) / DAY,
      i = Math.min(days - 1, Math.floor(d));
    return results.slice(0, i).reduce((x, r) => x + r + fix, 0) + (results[i] + fix) * (d - i);
  };
  const finals = desk.map((d) => ({ ...d, ...chooseEntry(d) }));
  function chooseEntry({ coin, side, days: [least, most], result }) {
    const past = pasts.get(coin),
      d = side === 'buy' ? 1 : -1,
      now = past.at(until),
      list = [];
    for (let t = until - most * DAY; t < until - least * DAY; t += 5 * MINUTE) {
      const p = past.at(t),
        made = (d * (now - p)) / p;
      list.push({ at: Math.round(t), off: Math.abs(made - result), made });
    }
    return list.sort((x, y) => x.off - y.off)[0];
  }
  /** An order that still waits today: put there after the price was last beyond it. One that is `partly` filled stands where the price turned today. */
  function placeWaiting(w) {
    const past = pasts.get(w.coin),
      d = w.side === 'buy' ? 1 : -1,
      way = past.way(until - w.ago * HOUR, until);
    if (w.partly) {
      const [at, turn] = way.reduce((x, y) => (d * (y[1] - x[1]) < 0 ? y : x));
      if (at < until - 20 * MINUTE)
        return { at: at - 40 * MINUTE, price: turn + d * past.tick(turn), size: past.offer(at, turn) / w.partly };
    }
    const price = past.at(until) * (1 + w.away),
      beyond = way.findLast(([, p]) => d * (p - price) <= 0);
    return { at: Math.min(until - MINUTE, Math.max(until - w.ago * HOUR, (beyond?.[0] ?? 0) + 11 * MINUTE)), price, size: w.size };
  }
  const busyFrom = new Map([
    ...waiting.map((w) => [w.coin, until - w.ago * HOUR - 3 * HOUR]),
    ...finals.map((f) => [f.coin, f.at - 3 * HOUR]),
  ]);
  /** Four to eight trades on a day, most of them while the person is awake (UTC+8). */
  const slots = [];
  for (let day = from + 20 * MINUTE; day < until; day += DAY) {
    const many = Math.floor(between(3, 8.6));
    for (let i = 0; i < many; i++) {
      const awake = chance(0.9) ? between(8.5, 24.8) : between(1, 8),
        at = Math.floor(day / DAY) * DAY + (awake - 8) * HOUR;
      if (at > from + 10 * MINUTE && at < until - 2 * HOUR) slots.push({ at, kind: chance(0.14) ? 'rest' : 'trade' });
    }
  }
  for (const f of finals) slots.push({ at: f.at, kind: 'final', f });
  for (const w of waiting) slots.push({ kind: 'wait', w, ...placeWaiting(w) });
  slots.sort((x, y) => x.at - y.at);

  const money = () => {
    for (const coin of inUse()) if (!last.has(coin)) showNow(coin);
    return venue.worth;
  };
  const own = () => money() - aside;
  const free = () => coins.map((c) => c.coin).filter((c) => !inUse().has(c));
  async function trade(at) {
    const equity = own(),
      want = outside * (1 + wanted(at)),
      gap = (want - equity) / equity;
    const win = chance(Math.min(0.92, Math.max(0.12, 0.56 + gap * 30)));
    const open = free(),
      cut = trips.length > 5;
    if (cut || open.length === 0) return;
    let best = null;
    for (let i = 0; i < 24; i++) {
      const coin = pick(open),
        past = pasts.get(coin),
        side = pick(['buy', 'sell']),
        d = side === 'buy' ? 1 : -1;
      if (past.from > at - DAY) continue;
      const hours = chance(0.12) ? between(20, 58) : 0.5 + between(0, 1) ** 2 * 19,
        end = Math.min(at + hours * HOUR, busyFrom.get(coin) ?? Infinity, until - 20 * MINUTE);
      if (end - at < 25 * MINUTE) continue;
      const price = past.at(at),
        wide = Math.max(0.004, past.swing(at) * between(0.9, 2.3)),
        bare = chance(0.125),
        far = wide * between(1.2, 2.7);
      const plan = {
        coin,
        side,
        d,
        from: at,
        until: end,
        price,
        wide,
        stop: price * (1 - d * wide),
        target: chance(0.8) ? price * (1 + d * far) : null,
        bare,
      };
      const seen = foresee(past, { ...plan, stop: bare ? null : plan.stop }),
        made = (d * (seen.price - price)) / price - 0.0011;
      const fits = made > 0 === win && (!bare || made > -wide * 1.6);
      const fit = { ...plan, seen, made };
      if (fits && Math.abs(made) > 0.002) {
        best = fit;
        break;
      }
    }
    if (!best) return;
    const { coin, side, d, price, wide, bare, made } = best;
    // What it may lose at its stop: a small part of the account, a little more when the day has to turn.
    const risk = equity * between(0.0022, 0.0062) * (Math.abs(gap) > 0.012 ? 1.6 : 1),
      size = pasts.get(coin).size(Math.min(risk / wide, equity * 0.75) / price);
    if (Number(size) * price < 60) return;
    const max = coins.find((c) => c.coin === coin).maxLeverage;
    await lever(coin, Math.min(max, pick([3, 5, 5, 8, 10])), coins.find((c) => c.coin === coin).onlyIsolated ? 'isolated' : 'cross');
    const limit = chance(0.27) ? price * (1 - d * between(0.0006, 0.0028)) : null;
    const done = await enter(coin, side, size, { stop: bare ? null : best.stop, target: best.target, limit });
    if (!done) return;
    trips.push({
      ...best,
      size,
      ids: done.ids,
      stopId: bare ? null : done.ids[1],
      limit,
      giveUp: at + between(0.7, 3) * HOUR,
      half: made > 0 && chance(0.42),
      moved: false,
      add: made > 0 && chance(0.1),
      entered: limit === null,
    });
  }
  /** An order far from the price that is taken back later: most of them never fill. */
  async function rest(at) {
    const coin = pick(free()),
      past = pasts.get(coin),
      side = pick(['buy', 'sell']),
      d = side === 'buy' ? 1 : -1,
      end = at + between(1.5, 9) * HOUR;
    if (!coin || past.from > at - DAY || end > (busyFrom.get(coin) ?? Infinity) || end > until - HOUR) return;
    const price = past.at(at),
      limit = price * (1 - d * past.swing(at) * between(1.4, 3)),
      size = past.size((own() * between(0.05, 0.16)) / price);
    await lever(coin, 5);
    const done = await enter(coin, side, size, { limit, stop: limit * (1 - d * past.swing(at) * 1.6) });
    if (done) waits.push({ coin, side, d, ids: done.ids, until: end, limit });
  }
  async function look() {
    const t = time.now,
      keep = [];
    for (const w of waits) {
      const filled = held(w.coin) !== 0n;
      if (filled) {
        keep.push(null);
        trips.push({
          coin: w.coin,
          side: w.side,
          d: w.d,
          price: w.limit,
          wide: 0.02,
          until: Math.min(t + between(2, 14) * HOUR, busyFrom.get(w.coin) ?? Infinity, until - 20 * MINUTE),
          ids: w.ids,
          stopId: w.ids[1],
          entered: true,
          half: chance(0.4),
          moved: false,
          add: false,
        });
      } else if (t >= w.until) {
        if (stands(w.ids[0])) {
          showNow(w.coin);
          await drop(w.coin, [w.ids[0]]);
        }
      } else keep.push(w);
    }
    waits = keep.filter(Boolean);
    const stay = [];
    for (const trip of trips) {
      const { coin, d } = trip,
        has = held(coin) !== 0n;
      if (!trip.entered) {
        if (has) {
          trip.entered = true;
        } else if (stands(trip.ids[0])) {
          if (t >= Math.min(trip.giveUp, trip.until)) {
            showNow(coin);
            await drop(coin, [trip.ids[0]]);
          } else stay.push(trip);
          continue;
        } else continue;
      }
      if (!has) continue;
      if (t >= trip.until) {
        await leave(coin);
        if (stands(trip.ids[0])) await drop(coin, [trip.ids[0]]);
        if (held(coin) !== 0n) stay.push(trip);
        continue;
      }
      const gained = (d * (last.get(coin) - trip.price)) / trip.price;
      if (trip.half && gained > trip.wide * 0.9) {
        trip.half = false;
        await leave(coin, 0.5);
        if (trip.stopId && stands(trip.stopId)) await moveStop(coin, trip.stopId, trip.price * (1 + d * 0.0012), trip.side);
        trip.moved = true;
      } else if (trip.add && gained > trip.wide * 0.4) {
        trip.add = false;
        showNow(coin);
        await send(atMarket(coin, trip.side, pasts.get(coin).size(Number(trip.size) * 0.4)));
      } else if (!trip.moved && !trip.half && trip.stopId && gained > trip.wide * 1.1 && stands(trip.stopId)) {
        trip.moved = true;
        await moveStop(coin, trip.stopId, trip.price * (1 + d * trip.wide * 0.35), trip.side);
      }
      stay.push(trip);
    }
    trips = stay;
  }
  /** One of the positions that are still open today. Its stop and target stand beyond everything the price did since. */
  async function openFinal(f) {
    const past = pasts.get(f.coin),
      d = f.side === 'buy' ? 1 : -1,
      price = past.at(time.now),
      seen = foresee(past, { side: f.side, from: time.now, until, stop: null, target: null });
    const now = past.at(until),
      low = d === 1 ? Math.min(seen.worst, now) : Math.max(seen.worst, now),
      high = d === 1 ? Math.max(seen.best, now) : Math.min(seen.best, now);
    const stop = f.stop === null ? null : d === 1 ? Math.min(low * 0.992, now * (1 - f.stop)) : Math.max(low * 1.008, now * (1 + f.stop));
    const target =
      f.target === null ? null : d === 1 ? Math.max(high * 1.006, now * (1 + f.target)) : Math.min(high * 0.994, now * (1 - f.target));
    if (held(f.coin) !== 0n) await leave(f.coin);
    await lever(f.coin, f.leverage, f.mode ?? 'cross');
    const done = await enter(f.coin, f.side, past.size(f.size), { stop: f.moved ? price * (1 - d * 0.03) : stop, target });
    if (!done) throw new Error(`the open position in ${f.coin} was not taken`);
    f.opened = { ids: done.ids, stop, target };
  }

  async function leaveWaiting({ w: { coin, side, leverage = 5, closesOnly, stop }, price, size }) {
    const past = pasts.get(coin);
    if (!inUse().has(coin)) await lever(coin, leverage);
    showNow(coin);
    if (closesOnly) await send(order(coin, side, past.size(size), { price: a(past.price(price)), reduceOnly: true }));
    else await enter(coin, side, past.size(size), { limit: price, stop: stop ? price * (1 + stop) : null });
  }

  let slot = 0,
    idle = from;
  for (;;) {
    while (pending.length && pending[0].at <= time.now) {
      const step = pending.shift(),
        before = money();
      await step.run(venue, { wallet, account, signer, send, showNow });
      aside += money() - before;
    }
    while (slot < slots.length && slots[slot].at <= time.now) {
      const s = slots[slot++];
      if (s.kind === 'final') await openFinal(s.f);
      else if (s.kind === 'wait') await leaveWaiting(s);
      else if (own() > 0) await (s.kind === 'rest' ? rest(s.at) : trade(time.now));
    }
    await look();
    // Somebody this active is seldom out of the market for long.
    if (venue.mine.positions.size > 0) idle = time.now;
    else if (time.now - idle > 70 * MINUTE && until - time.now > 3 * HOUR && own() > 0) await trade(time.now);
    for (const f of finals)
      if (f.moved && f.opened && !f.stopMoved && time.now > f.at + 9 * HOUR) {
        showNow(f.coin);
        f.stopMoved = true;
        if (stands(f.opened.ids[1])) await moveStop(f.coin, f.opened.ids[1], f.opened.stop, f.side);
      }
    if (time.now >= until) break;
    // As fine as the candles are: minutes for the last days, a quarter of an hour long ago.
    const left = until - time.now,
      step = left <= 3 * DAY ? MINUTE : left <= 17 * DAY ? 5 * MINUTE : 15 * MINUTE;
    await goTo(Math.min(until, Math.floor(time.now / step) * step + step));
  }
  venue.tick();
  await venue.settleFunding();
  return { venue, account, warnings, sent, refused, worth: money(), aside, open: finals };
}
