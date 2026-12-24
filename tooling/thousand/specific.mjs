import { picture } from './pictures.mjs';
// Extra TEST samples of complete orders, reviews and combined accounts.
import assert from 'node:assert/strict';
import { COINS, market, person, send, world } from '../../packages/venue-practice/src/practice.testkit.ts';
import { exchange } from '../../apps/customer/src/next/live/orders/exchange.testkit.ts';
import { becameOf, becameWords, madeBy } from '../../apps/customer/src/next/ui/columns/made.ts';
import { abs, num, U, sum, fmt, compare, tally } from './book.mjs';
import { ledger, shown } from './read.mjs';
const marketId = 'BTC-PERP';
const diffs = new Map();
function note(id, seed, got, wanted) {
  if (got !== wanted && !diffs.has(id)) {
    diffs.set(id, [seed, String(got), String(wanted)]);
    console.log('difference', id, seed);
    if (diffs.size >= 10) throw Error('ten differences');
  }
}
async function levels(seed) {
  const who = person('levels-' + seed);
  const w = world({ start: '100000' });
  const long = seed % 2 === 0;
  const a = long ? 'buy' : 'sell',
    b = long ? 'sell' : 'buy';
  const lot = (BigInt(1 + Math.floor(seed / 2)) * U) / 100n;
  const post = (side, amount, key) =>
    send(
      w,
      who,
      market(side, {
        symbol: marketId,
        price: side === 'buy' ? '54000' : '46000',
        amount: fmt(amount),
        clientOrderKey: 'test:' + seed + ':' + key,
      }),
    );
  try {
    w.live('BTC', { bid: '49999', ask: '50001', mark: '50000' });
    assert.ok((await post(a, lot, 'first')).accepted);
    const level = (px, sz) => ({ px, sz: fmt(sz) });
    w.venue.onBook({
      coin: 'BTC',
      timeMs: ++w.now,
      bids: [level('49995', lot), level('49994', lot)],
      asks: [level('50005', lot), level('50006', lot)],
    });
    assert.ok((await post(b, lot * 2n, 'second')).accepted);
    const db = ledger(w.copy()),
      raw = db.read(1, 100000n * U);
    db.close();
    const book = tally(raw, new Map([['BTC', 50000n * U]]));
    const view = await shown(w, who);
    if (seed === 0) picture(0, marketId, raw, book, view);
    for (const e of compare(raw, book, view)) note('levels ' + e, seed, true, false);
    assert.equal(raw.fills.length, 3);
    const last = raw.fills.at(-1);
    const position = view.positions[0];
    const outcome = {
      result: 'accepted',
      filled: fmt(lot * 2n),
      orders: [last.venueClientOrderId],
      left: { side: position.side, size: fmt(position.size) },
    };
    const r = madeBy(view.receipts, outcome).record;
    const side = long ? 'short' : 'long';
    const became = becameOf({ do: 'open', side, market: marketId }, outcome, r, position);
    note('A', seed, r?.did, 'turned');
    note('B', seed, becameWords(became, 'BTC', side), 'BTC ' + side + ' is open');
    assert.equal(position.size, lot);
    assert.equal(position.side, side);
  } finally {
    w.close();
  }
}
async function reviews(seed, trade) {
  const x = exchange();
  const tab = x.tab();
  const long = seed % 2 === 0;
  const stop = 50000n + (long ? -1n : 1n) * BigInt(300 + 10 * ((seed * 101) % 251));
  const risk = BigInt(10 + ((seed * 13) % 360));
  const draft = {
    do: 'open',
    market: marketId,
    side: long ? 'long' : 'short',
    size: { in: 'risk', amount: String(risk) },
    kind: 'market',
    stop: String(stop),
    target: 'none',
  };
  const made = await tab.review(draft);
  if ('refused' in made) throw Error('sample review ' + made.refused);
  const v = made.preview;
  const size = num(v.size);
  const result = (p, t) => {
    const entry = num(p),
      out = num(t);
    const fees = ((entry + out) * size * 55n) / (100000n * U);
    return ((out - entry) * size * (long ? 1n : -1n)) / U - fees;
  };
  const reach = (stop * (long ? 9n : 11n)) / 10n;
  note('C', seed, num(v.stopReach.price), reach * U);
  note('D', seed, num(v.stopReach.makes), result(v.worst, String(reach)));
  note('E', seed, num(v.ifStop), result(v.worst, String(stop)));
  note('F', seed, num(v.filled.ifStop), result(v.price, String(stop)));
  note('G', seed, -num(v.ifStop) <= risk * U, true);
  note('H', seed, /\bat most\b|maximum loss|most you can lose/i.test(made.words), false);
  if (!trade) return;
  const device = seed % 2 ? x.device() : x.tab();
  const concurrent = await device.review(draft);
  assert.ok(!('refused' in concurrent));
  const fault = [null, 'cut after', 'half', 'stops'][Math.floor(seed / 2) % 4];
  if (fault) x.faults.set(marketId, fault);
  const answers = await Promise.all([tab.send(made), tab.send(made), device.send(concurrent)]);
  x.faults.clear();
  const qty = num(x.held(marketId));
  note('I', seed, x.took.length, 1);
  note('J', seed, abs(qty), fault === 'half' ? (size / 2n / (U / 1000n)) * (U / 1000n) : size);
  const resting = x.resting(marketId).filter((o) => o.reduceOnly && o.trigger?.role === 'stop_loss' && !o.waitsForEntry);
  const cover = sum(resting, (o) => num(o.remaining));
  for (const answer of answers) {
    if (answer.result !== 'accepted') continue;
    if (answer.protected) note('K', seed, cover >= abs(qty), true);
    if (answer.left !== undefined) note('L', seed, answer.left?.size, fmt(abs(qty)));
  }
  for (const o of resting) note('M', seed, num(o.price), reach * U);
}
const list = Array.from({ length: 40 }, (_, i) => 'SAMPLE' + i);
export async function copies(seed) {
  if (!COINS.some((x) => x.coin === list[0])) COINS.push(...list.map((coin) => ({ ...COINS[1], coin })));
  const at = Date.parse('2026-12-22T10:10:00Z');
  const who = person('copy-' + seed);
  const pos = list.map((coin, i) => {
    const size = BigInt(1 + ((seed + i) % 9)) * (i % 2 ? 1n : -1n) * U;
    const value = size * BigInt(200 + i);
    return { coin, size, value, profit: size * BigInt(((seed + i) % 13) - 6), margin: 0n, isolated: false, leverage: 5 };
  });
  const worth = 100000n * U + sum(pos, (p) => p.profit);
  const account = {
    money: 'together',
    lists: [{ list: '', token: 0, worth: 0n, positions: pos }],
    coins: [{ token: 0, name: 'USDC', total: worth }],
    orders: [],
    sliced: [],
    leverage: new Map(),
    atMs: at,
    steady: true,
  };
  const zero = { worth: 0n, futures: 0n };
  const none = async () => ({ fromMs: null, lines: [] });
  const addresses = {
    account: async () => account,
    coins: async () => ({ prices: new Map([[0, U]]), pairs: new Map(), named: new Map([['USDC', 0]]) }),
    volume: async () => new Map(),
    total: async () => zero,
    role: async () => ({ is: 'never used' }),
    others: async () => [],
    traders: async () => [],
    fills: none,
    funding: none,
    moves: none,
    record: async () => ({ now: zero, points: [], futures: [] }),
  };
  const w = world({ addresses });
  const v = w.venue,
    a = who.account;
  const prices = () => list.forEach((coin, i) => w.live(coin, { bid: String(199 + i), ask: String(201 + i), mark: String(200 + i) }));
  try {
    prices();
    await v.readForCopy(a, { address: person('source-' + seed).account.owner });
    let view;
    for (let i = 0; i < 50; i++) {
      view = (await v.accountCopy(a)).value;
      if (view.copy && view.reading?.id === view.copy.reading) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(view.copy, 'snapshot ready');
    await v.copyAccount(a, { reading: view.reading.id, over: view.stands });
    for (let turn = 0; turn < 2; turn++) {
      const open = (await w.venue.positions(a)).value;
      note('N', seed, open.length, 40);
      for (const p of pos) {
        const o = open.find((o) => o.symbol === p.coin + '-PERP');
        note('O', seed, o?.size, abs(p.size));
        note('P', seed, o?.unrealisedPnl, p.profit);
        note('Q', seed, o?.entryPrice, ((p.value - p.profit) * U) / p.size);
      }
      note('R', seed, (await w.venue.accountSummary(a)).value.equity, worth);
      if (turn === 1)
        return {
          equity: (await w.venue.accountSummary(a)).value.equity,
          worth,
          length: open.length,
          equal: !['N', 'O', 'P', 'Q', 'R'].some((k) => diffs.has(k)),
        };
      if (turn === 0) {
        w.restart();
        prices();
      }
    }
  } finally {
    w.close();
  }
}
const broken = [];
async function cases(name, f, n) {
  try {
    for (let seed = 0; seed < n; seed++) await f(seed);
    console.log('total', name, n);
  } catch (e) {
    broken.push(name);
    console.log(
      'sample error',
      name,
      e.name,
      String(e.message).slice(0, 100),
      String(e.stack)
        .split('\n')
        .find((l) => l.includes('specific.mjs')),
    );
  }
}
if (process.argv[1].endsWith('specific.mjs')) {
  await cases('levels', levels, 10);
  await cases('reviews', (n) => reviews(n, n < 16), 1000);
  await cases('copies', copies, 20);
  console.log('total', JSON.stringify({ broken, diffs: [...diffs] }));
  assert.equal(broken.length + diffs.size, 0);
}
