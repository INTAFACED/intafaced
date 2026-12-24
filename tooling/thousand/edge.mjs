import { connection } from './connection.mjs';
import { picture } from './pictures.mjs';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual as same } from 'node:util';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  world,
  person,
  market,
  order,
  exit,
  send,
  signed,
  positionOf,
  openOf,
  fillsOf,
} from '../../packages/venue-practice/src/practice.testkit.ts';
import { exchange } from '../../apps/customer/src/next/live/orders/exchange.testkit.ts';
import { tally, compare, U, fmt, abs, num } from './book.mjs';
import { ledger, shown } from './read.mjs';
import { copies } from './specific.mjs';
const config = JSON.parse(readFileSync(new URL('round.json', import.meta.url)));
const marketId = 'BTC-PERP',
  start = '10000';
const counts = {},
  planted = new Set(),
  bad = new Map();
let seed,
  probe,
  totalFills = 0;
function failed(tag, a, b) {
  if (!bad.has(tag)) {
    const say = (v) => JSON.stringify(v, (_, n) => (typeof n === 'bigint' ? fmt(n) : n));
    console.log('difference', tag, seed, say(a)?.slice(0, 190), say(b)?.slice(0, 190));
    bad.set(tag, seed);
  }
  if (bad.size >= 10) throw Error('ten different failures');
}
const checked = (name, a, b, onFault = failed) => {
  if (!same(a, b)) onFault(name, a, b);
};
function see(name, actual, expected, plant) {
  if (probe) {
    const plantedReading = structuredClone(expected);
    plant(plantedReading);
    checked(name, plantedReading, expected, (tag) => planted.add(tag));
    assert.ok(planted.has(name), name);
    console.log('caught', name);
  }
  checked(name, actual, expected);
  counts[name] = (counts[name] ?? 0) + 1;
}
function read(w, initial = start) {
  const db = ledger(w.copy());
  try {
    return db.read(1, num(initial));
  } finally {
    db.close();
  }
}
async function reconcile(where, w, who, mark, initial = start) {
  const raw = read(w, initial),
    b = tally(
      raw,
      new Map([
        ['BTC', mark * U],
        ['HYPE', 60n * U],
      ]),
    ),
    v = await shown(w, who);
  const errors = compare(raw, b, v);
  for (const e of errors) failed(where + ' ' + e, true, false);
  return { raw, b, v };
}
const traded = async (w, who, ask) => {
  const out = await send(w, who, ask);
  if (!out.definite || !out.accepted) throw Error('unaccepted ' + ask.kind + ' ' + out.refusal?.code);
  return out;
};
function fresh(w) {
  w.live('BTC', { bid: '99999', ask: '100000', mark: '100000' });
}
async function gapped(w, who, lot, buy) {
  const side = buy ? 'buy' : 'sell',
    exitSide = buy ? 'sell' : 'buy';
  const at = buy ? '98000' : '102000';
  const quote = buy ? 96000n - BigInt(seed % 160) : 104000n + BigInt(seed % 160);
  const size = lot * 2n;
  fresh(w);
  await traded(w, who, market(side, { amount: fmt(size), price: buy ? '103000' : '97000' }));
  await traded(w, who, exit('stop_loss', exitSide, { at, amount: fmt(size) }));
  const before = await reconcile('before gap', w, who, 100000n);
  checked('guard in place', before.v.bare[marketId], 0n);
  if (probe) picture('armed', marketId, before.raw, before.b, before.v);
  w.venue.onAway(['BTC'], 'TEST price missing');
  let rejected = false;
  try {
    await signed(w, who, market(side, { price: '100000', amount: '0.1' }));
  } catch (e) {
    rejected = e.refusal?.code === 'feed_stale';
  }
  see('stale', [rejected, (await fillsOf(w, who)).length], [true, 1], (x) => (x[0] = false));
  w.now += 4000;
  const price = String(quote);
  w.book('BTC', { bid: String(quote - (buy ? 0n : 1n)), ask: String(quote + (buy ? 1n : 0n)), size: fmt(lot) });
  w.prices('BTC', price);
  const { v, raw, b } = await reconcile('gap', w, who, quote);
  if (probe) picture('gap', marketId, raw, b, v);
  see('gap', [raw.fills[1]?.price, raw.fills[1]?.side], [quote * U, exitSide], (x) => (x[0] = num(at)));
  see('partial stop', [raw.fills[1]?.amount, v.positions[0]?.size, v.bare[marketId]], [lot, lot, lot], (x) => (x[2] = 0n));
  w.live('BTC', { bid: String(quote - 1n), ask: String(quote + 1n), mark: price });
  const final = await reconcile('new book', w, who, quote);
  see('later book', [final.raw.fills.length, final.v.positions.length, final.v.bare[marketId] ?? null], [3, 0, null], (x) => (x[0] = 2));
  totalFills += final.raw.fills.length;
}
async function late(w, who, lot, buy) {
  const side = buy ? 'buy' : 'sell',
    other = buy ? 'sell' : 'buy',
    limit = buy ? '99500' : '100500';
  fresh(w);
  const ask = order(side, { price: limit, amount: fmt(lot * 6n), clientOrderKey: 'test:limit:' + seed });
  await traded(w, who, ask);
  const cancel = await signed(w, who, { kind: 'cancel_order', symbol: marketId, clientOrderKey: ask.clientOrderKey });
  const price = buy ? '99499' : '100501';
  const fill = (i) => ({ id: 'test:tape:' + seed + ':' + i, px: price, sz: fmt(lot), takerSide: other, timeMs: ++w.now });
  w.venue.onAway(['BTC'], 'TEST disconnect');
  const missed = fill(0);
  w.venue.onTrades('BTC', [missed]);
  fresh(w);
  const a = fill(1),
    b = fill(2);
  w.venue.onTrades('BTC', [b, a]);
  const position = async () => (await positionOf(w, who))?.size;
  see('reordered prints', [await position(), (await fillsOf(w, who)).length], [lot * 2n, 2], (x) => (x[0] = lot));
  w.venue.onTrades('BTC', [a, b, missed]);
  see('overlap', [await position()], [lot * 2n], (x) => (x[0] += lot));
  const c = fill(3);
  w.venue.onTrades('BTC', [c, c]);
  const partial = (await openOf(w, who))[0];
  see('duplicate print', [await position()], [lot * 3n], (x) => (x[0] += lot));
  see('partial limit', [partial?.remaining, partial?.status], [lot * 3n, 'partially_filled'], (x) => (x[0] = 0n));
  const answer = await w.venue.submit(cancel.prepared, cancel.signature);
  w.venue.onTrades('BTC', [fill(4)]);
  see('cancel during fill', [answer.accepted, (await openOf(w, who)).length, await position()], [true, 0, lot * 3n], (x) => (x[1] = 1));
  const { raw } = await reconcile('cancel', w, who, 100000n);
  await connection(seed, raw, await positionOf(w, who), see);
  totalFills += raw.fills.length;
}
async function liquid(w, who) {
  w.live('BTC', { bid: '100000', ask: '100010' });
  await traded(w, who, { kind: 'update_leverage', symbol: marketId, leverageBps: 400000, marginMode: 'cross' });
  const lot = 1200000000000000000n + (BigInt(seed % 90) * U) / 1000n;
  await traded(w, who, market('buy', { amount: fmt(lot), price: '101000' }));
  const p = await positionOf(w, who);
  const threshold = p.liquidationPrice.value / U;
  w.live('BTC', { bid: String(threshold + 1n), ask: String(threshold + 2n) });
  const first = (await positionOf(w, who))?.size;
  w.live('BTC', { bid: String(threshold - 1n), ask: String(threshold) });
  const after = (await positionOf(w, who))?.size;
  const lower = threshold - 400n;
  w.live('BTC', { bid: String(lower), ask: String(lower + 1n) });
  const events = (await w.venue.liquidations(who.account, new Date(0))).value;
  const { raw, v } = await reconcile('liquidation', w, who, lower);
  // The first reduction puts the account back above maintenance. The second drop starts a new liquidation.
  const parts = events.flatMap((e) => e.parts);
  const ids = raw.fills.slice(1).map((f) => f.fillId);
  const linked = parts.length === ids.length && parts.every((part) => ids.includes(part.partId));
  see(
    'liquidation',
    [first, after, v.positions.length, events.map((e) => e.state), linked, parts.map((p) => fmt(p.size)).sort()],
    [lot, (lot * 4n) / 5n, 0, ['done', 'done'], true, [fmt(lot / 5n), fmt((lot * 4n) / 5n)].sort()],
    (x) => (x[2] = 1),
  );
  see('large', [raw.fills[0].amount, raw.fills[0].price], [lot, 100010n * U], (x) => (x[0] /= 1000n));
  totalFills += raw.fills.length;
}
async function mixed(w, who, lot, buy) {
  const tiny = (BigInt(11 + (seed % 8)) * U) / 100000n;
  fresh(w);
  w.live('HYPE', { bid: '59.99', ask: '60.01', mark: '60' });
  await traded(w, who, market('buy', { symbol: 'HYPE-USDC', price: '61', amount: '1' }));
  await traded(w, who, market(buy ? 'buy' : 'sell', { price: buy ? '103000' : '97000', amount: fmt(tiny) }));
  const raw = read(w);
  const hour = (Math.floor(w.now / 3600000) + 1) * 3600000;
  w.rates.push({ timeMs: hour, rate: seed % 3 ? '0.0001' : '-0.0002', premium: null });
  w.now = hour + 200;
  fresh(w);
  w.venue.tick();
  await w.venue.settleFunding();
  w.restart();
  fresh(w);
  w.live('HYPE', { bid: '59.99', ask: '60.01', mark: '60' });
  await w.venue.settleFunding();
  const end = await reconcile('funded', w, who, 100000n);
  see('tiny', [end.v.positions[0]?.size], [tiny], (x) => (x[0] = 0n));
  see(
    'mixed',
    [end.v.positions.length, end.v.balances.find((b) => b.asset === 'HYPE')?.total],
    [1, raw.fills[0].amount - raw.fills[0].venueFee],
    (x) => (x[1] = 0n),
  );
  see(
    'funding',
    [end.raw.funding.length, end.raw.funding[0]?.amount],
    [1, tiny * (buy ? -1n : 1n) * (seed % 3 ? 10n : -20n)],
    (x) => (x[1] *= 2n),
  );
  totalFills += end.raw.fills.length;
}
async function cut(w, who, lot, buy) {
  const side = buy ? 'buy' : 'sell';
  fresh(w);
  const req = await signed(w, who, market(side, { price: buy ? '103000' : '97000', amount: '0.01', clientOrderKey: 'test:cut:' + seed }));
  const terminate = (when) =>
    w.restart(() => {
      const r = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(new URL('cut.mjs', import.meta.url)), w.path, String(seed), side, when],
        { timeout: 15000 },
      );
      if (r.status !== (when === 'during' ? 86 : 87))
        throw Error(
          'worker did not reach ' +
            when +
            ' ' +
            r.status +
            ' ' +
            String(r.stderr)
              .split('\n')
              .find((line) => /\bError:/.test(line))
              ?.slice(0, 90),
        );
    });
  terminate('during');
  fresh(w);
  const before = read(w);
  see('restart in order', [before.actions, before.fills.length, before.ids.length], [0, 0, 0], (x) => (x[0] = 1));
  terminate('after');
  fresh(w);
  const replay = await w.venue.submit(req.prepared, req.signature);
  const { v, raw } = await reconcile('restart', w, who, 100000n);
  see(
    'lost reply',
    [replay.definite, replay.reason, raw.actions, raw.fills.length, v.positions[0]?.size],
    [false, 'already_submitted', 1, 1, num('0.01')],
    (x) => (x[3] = 2),
  );
  totalFills += raw.fills.length;
}
async function devices() {
  const x = exchange(),
    a = x.tab(),
    b = x.device();
  const draft = {
    do: 'open',
    market: marketId,
    side: seed % 2 ? 'long' : 'short',
    size: { in: 'risk', amount: String(12 + (seed % 80)) },
    kind: 'market',
    stop: seed % 2 ? '48000' : '52000',
    target: 'none',
  };
  const [one, two] = await Promise.all([a.review(draft), b.review(draft)]);
  assert.ok(one.preview && two.preview);
  x.state.fillsBehind = 2;
  x.faults.set(marketId, 'cut after');
  await Promise.all([a.send(one), b.send(two), a.send(one)]);
  x.faults.clear();
  see('two devices', [x.took.length, abs(num(x.held(marketId)))], [1, num(one.preview.size)], (x) => (x[0] = 2));
}
async function copied() {
  const c = await copies(seed);
  see('copy', [c.equity], [c.worth], (x) => (x[0] += U / 100n));
  see('forty', [c.length, c.equal], [40, true], (x) => (x[0] = 39));
}
async function run(n, trial) {
  seed = n;
  probe = trial;
  for (const f of [gapped, late, liquid, mixed, cut, devices, copied]) {
    const w = world({ start });
    try {
      await f(w, person('edge-' + seed), (BigInt(10 + ((seed * 7) % 100)) * U) / 10000n, seed % 2 === 0);
    } catch (e) {
      failed(
        f.name + ' error',
        e.name +
          ' ' +
          String(e.message).slice(0, 100) +
          ' ' +
          String(e.stack)
            .split('\n')
            .find((x) => x.includes('edge.mjs'))
            ?.slice(-75),
        'completed',
      );
    } finally {
      w.close();
    }
  }
}
await run(12, true);
if (config.days > 0) {
  assert.equal(bad.size, 0);
  assert.equal(planted.size, 23);
}
for (let i = 0; i < config.days; i++) await run(config.first + i + Number(process.argv[2]) * config.days, false);
console.log(
  'total',
  JSON.stringify({ first: config.first, days: config.days, fills: totalFills, counts, planted: planted.size, found: [...bad] }),
);
assert.equal(bad.size, 0);
