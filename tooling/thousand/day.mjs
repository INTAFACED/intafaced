import { picture } from './pictures.mjs';
import { coverageOf, coverage } from './census.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { world, signed, person, market, order } from '../../packages/venue-practice/src/practice.testkit.ts';
import { U, fmt, num, tally, compare } from './book.mjs';
import { ledger, shown } from './read.mjs';
const config = JSON.parse(readFileSync(new URL('round.json', import.meta.url)));
const historic = process.env.OLD === 'test';
const hour = 3600000;
const BTC = 'BTC-PERP';
const coin = ['BTC', 'HYPE'];
const unit = (c) => (c === 'BTC' ? U / 100000n : U / 100n);
const opposite = (side) => (side === 'buy' ? 'sell' : 'buy');
const count = {
  days: 0,
  orders: 0,
  accepted: 0,
  fills: 0,
  replays: 0,
  restarts: 0,
  hours: 0,
  payments: 0,
  credits: 0,
  spots: 0,
  stops: 0,
  moves: 0,
  gaps: 0,
  offline: 0,
  turns: 0,
  partials: 0,
  inspections: 0,
};
const found = new Map();
const drift = { days: 0, closed: 0, off: 0, max: 0n };
const cents = (n) => (n < 0n ? -1n : 1n) * (((n < 0n ? -n : n) + U / 200n) / (U / 100n));
const diagnostic = (key, seed, step) => {
  if (!found.has(key)) {
    found.set(key, [seed, step]);
    console.log('difference', key, seed, step);
  }
  if (found.size >= 10) throw Error('ten differences');
};
function checkTools(raw, b, view, other) {
  const clean = compare(raw, b, view);
  assert.deepEqual(clean, []);
  const trials = {
    'open total': (x) => (x.totals[BTC].value = '0'),
    'written total': (x) => (x.totals[BTC].says = '$0.00'),
    cash: (x) => (x.balances[0].total += U / 100n),
    equity: (x) => (x.equity -= U / 100n),
    average: (x) => (x.positions[0].entryPrice += U),
    quantity: (x) => (x.positions[0].size *= 2n),
    direction: (x) => (x.positions[0].side = 'short'),
    protection: (x) => (x.bare[BTC] = x.positions[0].size / 2n),
    owner: (x) => x.fillIds.push(other.fillIds[0]),
    'one order': (x) => x.historyIds.push(x.historyIds[0]),
    status: (x) => (x.deals[BTC].is = 'closed'),
    'flat receipt': (x) => (x.receipts[0].did = 'closed'),
    'receipt fee': (x) => (x.receipts[0].fee.amount = '0'),
    'activity net': (x) => (x.sums.earned = '0'),
    unknown: (x) => (x.unknown = '0'),
  };
  for (const [label, plant] of Object.entries(trials)) {
    const broken = structuredClone(view);
    plant(broken);
    assert.ok(compare(raw, b, broken).includes(label), label);
    console.log('caught', label);
  }
  assert.deepEqual(compare(raw, b, view), []);
}
async function run(seed, calibrate = false) {
  let s = seed + 275939;
  const roll = (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 4294967296) * n);
  };
  const seen = coverageOf();
  const style = seed % 8;
  const start = (style === 5 ? 100000000n : 100000n) * U;
  const w = world({ start: fmt(start) });
  const people = [person('day-' + seed), person('neighbour-' + seed)];
  let version = -1;
  const cached = new Map();
  const marks = new Map([
    ['BTC', 50000n * U],
    ['HYPE', 60n * U],
  ]);
  const show = (c) => {
    const m = marks.get(c),
      tick = c === 'BTC' ? U : U / 100n;
    w.book(c, { bid: fmt(m - tick), ask: fmt(m + tick), size: c === 'BTC' ? '1000' : '1000000' });
    w.prices(c, fmt(m));
  };
  const refresh = () => coin.forEach(show);
  const data = (i = 0) => {
    if (version !== w.now) {
      cached.clear();
      version = w.now;
    }
    if (!cached.has(i)) {
      const db = ledger(w.copy());
      try {
        cached.set(i, db.read(i + 1, start));
      } finally {
        db.close();
      }
    }
    return cached.get(i);
  };
  const examples = new Set();
  let captured = false;
  let step = -1;
  async function inspect(i = 0) {
    const raw = data(i),
      b = tally(raw, marks),
      view = await shown(w, people[i]);
    if (calibrate) return { raw, b, view };
    if (i === 0) seen.during(view);
    if (
      i === 0 &&
      !captured &&
      ((seed === 287 && step === 127 && b.held.get('HYPE-PERP')?.qty === 35n * U) ||
        (seed === 520 && step === 38 && b.ended.at(-1)?.net === -4705136187500000000n))
    ) {
      captured = true;
      picture(seed, seed === 287 ? 'HYPE-PERP' : BTC, raw, b, view);
    }
    for (const e of compare(raw, b, view)) {
      if (config.trace && !examples.has(e)) {
        examples.add(e);
        const m =
          e === 'missing result'
            ? Object.keys(view.soFar).find((k) => !view.soFar[k])
            : b.ended.find((t) => view.ended.find((u) => u.market === t.m && u.closedAt === t.at)?.result !== fmt(t.net))?.m;
        const fs = raw.fills.filter((f) => f.symbol === m);
        const start = Date.parse(fs[0]?.filledAt);
        const words = fs.map((f) => [
          Date.parse(f.filledAt) - start,
          fmt(f.positionBefore),
          fmt(f.amount * (f.side === 'sell' ? -1n : 1n)),
          fmt(f.price),
          fmt(f.venueFee),
          f.realisedPnl === null ? null : fmt(f.realisedPnl),
        ]);
        console.log(
          'sample data',
          JSON.stringify({
            seed,
            step,
            m,
            words,
            open: view.positions.filter((x) => x.symbol === m).map((x) => [x.side, fmt(x.size)]),
            paid: raw.funding.filter((x) => x.symbol === m).map((x) => [Date.parse(x.periodAt) - start, fmt(x.amount)]),
            closed: b.ended.filter((t) => t.m === m).map((t) => [t.at - start, fmt(t.net)]),
            said: view.ended.filter((t) => t.market === m).map((t) => [t.closedAt - start, t.result]),
          }),
        );
      }
      diagnostic(e, seed, step);
    }
    count.inspections++;
    return { raw, b, view };
  }
  async function send(i, intent, replay = 0) {
    const who = people[i],
      before = data(i);
    w.now++;
    let result;
    try {
      const { prepared, signature } = await signed(w, who, intent);
      const submit = () => w.venue.submit(prepared, signature);
      if (replay === 1) {
        const [a, b] = await Promise.all([submit(), submit()]);
        const [first, other] = a.definite ? [a, b] : [b, a];
        assert.deepEqual(other, historic ? first : { definite: false, reason: 'already_submitted' });
        result = first;
      } else {
        result = await submit();
        if (replay === 2) {
          w.restart();
          refresh();
          assert.deepEqual(await submit(), historic ? result : { definite: false, reason: 'already_submitted' });
          if (!calibrate) count.restarts++;
        }
      }
      const after = data(i);
      if (after.actions !== before.actions + 1) diagnostic('submission count', seed, step);
      const n = intent.orders?.length ?? 1;
      if (after.ids.length - before.ids.length > n) diagnostic('extra order', seed, step);
      if (!calibrate && replay) count.replays++;
    } catch (e) {
      if (e.name !== 'VenueRefusalError') throw e;
      return false;
    }
    return result.definite && result.accepted;
  }
  const open = (key, side, amount = '0.01') =>
    market(side, { symbol: BTC, price: side === 'buy' ? '54000' : '46000', amount, clientOrderKey: key });
  function guard(symbol, side, amount, at, key, parent) {
    return market(side, {
      symbol,
      price: fmt(((side === 'sell' ? at * 9n : at * 11n) / 10n / U) * U),
      amount,
      reduceOnly: true,
      trigger: { price: at, source: 'mark', role: 'stop_loss' },
      clientOrderKey: key,
      ...(parent ? { parentClientOrderKey: parent } : {}),
    });
  }
  try {
    refresh();
    for (const p of people) await w.venue.balances(p.account);
    assert.ok(await send(1, open('test:other:' + seed, 'sell', '0.007')));
    if (calibrate) {
      assert.ok(await send(0, open('test:initial', 'buy')));
      assert.ok(await send(0, guard(BTC, 'sell', '0.01', 48000n * U, 'test:stop')));
      const { raw, b, view } = await inspect();
      assert.equal(view.bare[BTC], 0n);
      checkTools(raw, b, view, (await inspect(1)).view);
      assert.ok(await send(0, open('test:reverse', 'sell', '0.02')));
      const turned = await inspect();
      const bad = structuredClone(turned.view);
      const close = bad.receipts.find((x) => x.did === 'turned');
      const booked = turned.b.orders.get(close.id);
      assert.ok(booked.starts > 0n);
      close.brings = fmt(booked.closed - booked.fee);
      assert.ok(compare(turned.raw, turned.b, bad).includes('receipt close'));
      console.log('caught receipt close');
      console.log('closing share', turned.view.receipts.find((x) => x.id === close.id).brings, 'whole order', close.brings);
      assert.deepEqual(compare(turned.raw, turned.b, turned.view), []);
      return;
    }
    await inspect(1);
    let latest = (await inspect()).view;
    for (step = 0; step < config.steps; step++) {
      const key = 'test:' + seed + ':' + step;
      const c = coin[roll(2)],
        tick = c === 'BTC' ? U : U / 100n;
      const symbol = (style === 0 ? 'BTC' : c) + (roll(100) < (style === 3 ? 53 : 15) ? '-USDC' : '-PERP');
      const base = symbol.split('-')[0];
      const spot = symbol.endsWith('USDC');
      if (step % 37 === 7) {
        const hourAt = (Math.floor(w.now / hour) + 1) * hour;
        w.rates.push({ timeMs: hourAt, rate: roll(2) ? '0.00012' : '-0.00023', premium: null });
        w.now = hourAt + 500;
        refresh();
        w.venue.tick();
        await w.venue.settleFunding();
        count.hours++;
        latest = (await inspect()).view;
      }
      if (step % 33 === 10) {
        w.now++;
        const deposit = { asset: 'USDC', amount: BigInt(roll(900) + 1) * U, ref: '84532:credit-' + seed + '-' + step + ':0' };
        assert.equal(w.venue.credit(people[0].account, deposit), true);
        assert.equal(w.venue.credit(people[0].account, deposit), false);
        count.credits++;
        latest = (await inspect()).view;
      }
      if (step % 42 === 14) {
        w.restart();
        refresh();
        count.restarts++;
        latest = (await inspect()).view;
      }
      if (step % 30 === 11) {
        w.venue.onAway([c], 'TEST offline');
        count.offline++;
        refresh();
        latest = (await inspect()).view;
      }
      const gap = roll(100) < (style === 2 ? 13 : 4);
      const before = marks.get(c);
      const shift = BigInt(roll(2) ? 1 : -1) * (gap ? before / 15n : tick * BigInt(1 + roll(23)));
      marks.set(c, ((before + shift) / tick) * tick);
      if (gap) {
        count.gaps++;
        seen.cross(c, before, marks.get(c), data());
      }
      show(c);
      latest = (await inspect()).view;
      const m = marks.get(base);
      const pos = latest.positions.find((p) => p.symbol === symbol);
      const held = latest.balances.find((p) => p.asset === base)?.free ?? 0n;
      let side = roll(2) ? 'buy' : 'sell';
      let size = (base === 'BTC' ? 30n : 50n) * unit(base) * BigInt(style === 4 ? 1 : 1 + roll(style === 5 ? 900 : 32));
      const act = roll(100);
      let reduceOnly = false;
      if (spot) {
        if (held < unit(base) * 30n || act < 52) side = 'buy';
        else {
          side = 'sell';
          size = (held / BigInt(1 + roll(3)) / unit(base)) * unit(base);
        }
      } else if (pos) {
        const same = pos.side === 'long' ? 'buy' : 'sell';
        if (act < 30) {
          side = opposite(same);
          reduceOnly = true;
          size = pos.size;
          if (act < 19 && size >= unit(base) * 2n) {
            size = (size / 2n / unit(base)) * unit(base);
            count.partials++;
          }
        } else if (act < 49) {
          side = opposite(same);
          size += pos.size;
          count.turns++;
        } else if (act < 72) side = same;
      }
      const at = (m / U) * U;
      const low = at - (at / 25n / U) * U,
        high = at + (at / 25n / U) * U;
      const amount = fmt(size),
        price = fmt(side === 'buy' ? high : low);
      const entry = market(side, { amount, price, symbol, reduceOnly, clientOrderKey: key });
      const stops = data().live.filter((o) => o.trigger?.state === 'waiting');
      let intent = entry;
      if (stops.length && act >= 95) {
        const o = stops[roll(stops.length)];
        const mid = marks.get(o.symbol.split('-')[0]);
        const triggerPrice = ((o.side === 'sell' ? mid * 98n : mid * 102n) / 100n / U) * U;
        intent = { kind: 'move_trigger', symbol: o.symbol, venueClientOrderId: o.venueClientOrderId, triggerPrice, price: o.price };
        count.moves++;
      } else if (!spot && !reduceOnly && roll(100) < 22) {
        const stop = guard(symbol, opposite(side), amount, side === 'buy' ? low : high, key + ':stop', key);
        intent = { kind: 'place_orders', actionKey: key + ':group', orders: [entry, stop] };
      } else if (!reduceOnly && roll(100) < 10) {
        intent = order(side, { amount, symbol, clientOrderKey: key, price: fmt(side === 'buy' ? low : high) });
      }
      const replay = roll(100);
      const yes = await send(0, intent, replay < 6 ? 1 : replay < 9 ? 2 : 0);
      if (intent.kind.startsWith('place_')) count.orders++;
      if (yes && intent.kind.startsWith('place_')) {
        count.accepted++;
        if (replay < 6) seen.saw('sameSignature');
        else if (replay < 9) seen.saw('postCommit');
      }
      latest = (await inspect()).view;
      if (step % 15 === 4) await inspect(1);
    }
    await inspect(1);
    const r = data();
    await seen.finish(w, people[0].account, r);
    let different = false;
    for (const t of tally(r, marks).ended) {
      drift.closed++;
      const reported = latest.ended.find((e) => e.closingFillId === t.id);
      const diff = cents(num(reported.result)) - cents(t.cashNet);
      if (diff === 0n) continue;
      different = true;
      drift.off++;
      const gap = diff < 0n ? -diff : diff;
      if (gap > drift.max) {
        drift.max = gap;
        const rows = r.fills.filter((x) => x.symbol === t.m);
        const index = rows.findIndex((x) => x.fillId === t.id);
        const tiny = rows
          .slice(0, index + 1)
          .slice(-6)
          .map((x) => [fmt(x.positionBefore), x.side, fmt(x.amount), fmt(x.price), fmt(x.venueFee)]);
        console.log('money', seed, t.m, index, reported.result, fmt(t.cashNet), JSON.stringify(tiny));
      }
    }
    if (different) drift.days++;
    count.fills += r.fills.length;
    count.payments += r.funding.length;
    count.spots += r.fills.filter((x) => x.symbol.endsWith('-USDC')).length;
    count.stops += r.live.filter((x) => x.trigger).length;
    count.days++;
  } finally {
    w.close();
  }
}
const first = config.first + Number(process.argv[2]) * config.days;
if (config.census && first === 1211) config.days = 200;
await run(0, true);
for (const seed of [...(config.trace ?? []), ...Array.from({ length: config.days }, (_, i) => first + i)]) {
  try {
    await run(seed);
  } catch (e) {
    console.log('seed', seed);
    throw e;
  }
  if (seed % 10 === 0) console.log('progress', seed, count.accepted);
}
console.log('audit', JSON.stringify(coverage));
console.log('cash versus fill basis', JSON.stringify({ ...drift, max: String(drift.max) }));
console.log('total', JSON.stringify({ first, ...count, found: [...found] }));
assert.ok(count.payments > 0 && count.fills > 0);
assert.equal(found.size, 0);
assert.equal(drift.off, 0);
