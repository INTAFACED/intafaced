// Proves, without starting or touching anything: the living-market script refuses outside the
// local test stack, and its synthetic price walk and quote ladder are deterministic, bounded and
// integer-only. Run: pnpm local:market:test
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProcessIdentity } from './local-test-state.mjs';
import {
  GuardError,
  unquotedMarkets,
  assertLocalTarget,
  bandEdgeQuote,
  crossingQuote,
  marketStatus,
  MARKET_OFF_CUSTODY_OFF,
  staleAfterMs,
  startArgs,
  buildLadder,
  createPriceWalk,
  crossingSide,
  crossingLegs,
  bookMid,
  parseShift,
  shiftedMid,
  quoteOrder,
  placingOrder,
  shiftQuoted,
  crossesOn,
  missedMinute,
  quotesInTheWay,
  quotesThisCycle,
  holdTaken,
  HOLD_MAX_MS,
  stillThisCycle,
  stillTaken,
  STILL_MAX_MS,
  walkedMid,
  takerCrosses,
  stackNotActive,
  STACK_INACTIVE_LIMIT_MS,
  fromScaled,
  HISTORY_EDGE_WINDOW_MS,
  TAPE_CLIENT_PREFIX,
  historyBudgetWait,
  laterEdgeBudget,
  readEdgeBudget,
  tapeWindow,
  TAPE_RETRY_WAITS_MS,
  transientTapeRefusal,
  toScaled,
  toScaledFloor,
} from './local-test-market.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'local-test-market.mjs');
// The script reads the stack's folder from LOCAL_STACK_STATE when it is set (a cloud container sets it), so `start` below
// would start the TEST market maker on the running stack instead of refusing in this test's empty home (failure it
// prevents: it did, and a history run on that stack then met the maker's trades). These checks are about that home only.
delete process.env.LOCAL_STACK_STATE;
const run = (home, args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });

const home = mkdtempSync(join(tmpdir(), 'local-test-market-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
const marker = (extra = {}) => JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 14500, matching: 14505 }, ...extra });
try {
  // 1. No state directory at all.
  let r = run(home, ['start']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: state directory .* not found/);

  // 2. State directory but no marker.
  mkdirSync(state, { recursive: true });
  r = run(home, ['stop']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: marker .* not found/);

  // 3. A marker that is not ours.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports: {} }));
  assert.throws(() => assertLocalTarget({ home }), /not a local test stack marker/);

  // 4. Good marker: the default local target passes; every non-local target is refused.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), marker());
  assert.doesNotThrow(() => assertLocalTarget({ home }));
  for (const url of [
    'https://api.intafaced.com',
    'http://localhost:14500', // name, not the loopback address Edge accepts
    'http://10.0.0.5:14500',
    'http://127.0.0.1:5432', // local, but not a port of this stack
    'http://127.0.0.1', // default port 80
    'not a url',
    'https://127.0.0.1:14500', // wrong scheme
  ]) {
    assert.throws(() => assertLocalTarget({ home, urls: [url] }), GuardError, url);
  }

  // 4b. A hold with no maker running is saved and returns; release and unshift clear it.
  const holdFile = join(state, 'run', 'market-hold.json');
  r = run(home, ['hold', 'BTC/USDT']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /BTC\/USDT held; the test market is not running/);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(holdFile, 'utf8'))['BTC/USDT']));
  r = run(home, ['release', 'BTC/USDT']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {});
  run(home, ['hold', 'BTC/USDT']);
  r = run(home, ['unshift']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hold released for BTC\/USDT/);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {});
  r = run(home, ['hold', 'NOPE/USDT']);
  assert.equal(r.status, 2, r.stderr);

  // 4c. A hold left set by a file that never released it (a worker killed in J-cex-spot-10-custodial, a `market` file that holds the
  // book; J-cex-spot-03 and J-cex-spot-08 trade on the venue and no longer hold it) does not outlive the
  // file: the journeys' world restore, entering the next file, clears it (world-restore.mjs restoreWorld, `unshift`).
  // Failure it prevents: a frozen BTC/USDT book for every journey file after it.
  run(home, ['hold', 'BTC/USDT']);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(holdFile, 'utf8'))['BTC/USDT']));
  const realApp = resolve(dirname(script), '../../apps/customer/tests/real-app');
  const between = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const w = await import(${JSON.stringify(join(realApp, 'world-restore.mjs'))});
       await w.enterFile(${JSON.stringify(join(realApp, 'J-cex-spot-10-custodial.pw.mjs'))});
       await w.enterFile(${JSON.stringify(join(realApp, 'J-cex-spot-04.pw.mjs'))});`,
    ],
    { env: { ...process.env, HOME: home, TEST_PARALLEL_INDEX: 'hold-leak' }, encoding: 'utf8' },
  );
  assert.equal(between.status, 0, between.stderr);
  assert.deepEqual(JSON.parse(readFileSync(holdFile, 'utf8')), {}, 'a hold outlived the journey file that set it');
  // With no maker running the restore waits for none of its cycles (it waited 90 s here before).
  assert.doesNotMatch(between.stdout, /market maker not settled/, 'the restore waited for a maker that is not running');
  // 4d. Entering a journey file asks for a still market (no walk, no crossing) unless the file has a `// Market: live`
  // line; with no maker running, the request waits in its file for the maker's next start. `live` clears it.
  const stillFile = join(dirname(holdFile), 'market-still.json');
  assert.ok(Number.isFinite(JSON.parse(readFileSync(stillFile, 'utf8')).askedAt), 'a journey file entered on a live market');
  r = run(home, ['live']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not running; it starts live when it does/);
  assert.equal(existsSync(stillFile), false);
  r = run(home, ['still']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not running; it starts still when it does/);
  assert.ok(Number.isFinite(JSON.parse(readFileSync(stillFile, 'utf8')).askedAt));
  // 5. Through the command line as well: a real-looking target never gets past the guard.
  r = run(home, ['start', '--edge-url', 'https://api.intafaced.com']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /is not http:\/\/127\.0\.0\.1/);
  // 5b. `history` sits behind the same guard, and refuses a nonsense bar count before any call.
  r = run(home, ['history', '--edge-url', 'https://api.intafaced.com']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /is not http:\/\/127\.0\.0\.1/);
  for (const bad of [
    ['--bars', '0'],
    ['--bars', '2001'],
    ['--bars', '1.5'],
    ['--step-minutes', '0'],
    ['--step-minutes', '1441'],
    ['--trades-per-bar', '0'],
    ['--trades-per-bar', '7'],
    ['--bars', '1000', '--trades-per-bar', '6'],
    ['--bars', '1000', '--step-minutes', '60'],
    ['--bars', '744', '--step-minutes', '60'], // exactly 31 days: one bar of slack is needed
  ]) {
    r = run(home, ['history', ...bad]);
    assert.equal(r.status, 2, `${bad.join(' ')}: ${r.stderr}`);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

// 5c. The tape history window: trades evenly spaced inside closed bars, the newest bar ending where the current bucket
// starts. svc-trade matches the client id prefix exactly (services/svc-trade/src/spot/local-test-tape.ts).
{
  const step = 15 * 60_000;
  const now = Date.UTC(2026, 9, 23, 0, 52, 13);
  const end = Date.UTC(2026, 9, 23, 0, 45);
  const one = tapeWindow({ nowMs: now, trades: 210, stepMs: step });
  assert.deepEqual(one, { startMs: end - 210 * step, stepMs: step });
  const three = tapeWindow({ nowMs: now, trades: 630, stepMs: step, perBar: 3 });
  assert.deepEqual(three, { startMs: end - 210 * step, stepMs: step / 3 });
  // Trade i lands in bar floor(i / 3): three per bar, and the last one before the current bucket.
  const bar = (i) => Math.floor((three.startMs + i * three.stepMs) / step);
  assert.deepEqual([bar(0), bar(1), bar(2), bar(3)], [bar(0), bar(0), bar(0), bar(0) + 1]);
  assert.ok(three.startMs + 629 * three.stepMs < end);
  assert.equal(bar(629), end / step - 1);
  assert.throws(() => tapeWindow({ nowMs: now, trades: 7, stepMs: 1000, perBar: 7 }), /divide evenly/);
  assert.equal(TAPE_CLIENT_PREFIX, 'LTEST-TAPE-');
  assert.ok(`${TAPE_CLIENT_PREFIX}abcdef-${5000 * 5}`.length <= 64); // the order contract's client id limit
}

// 5c2. A tape order a service refused as unavailable is tried again, a few times; a refusal about the order is not.
// The reasons are the ones the writer logged on 10 Nov (main's run 42745917050 shard 11, run 42760091859 shard 22).
{
  for (const reason of [
    'refused authority.unavailable',
    'refused HTTP 503 edge.venue_halt_unavailable',
    'refused trade.matching_unavailable',
    'refused HTTP 502 bad gateway',
    'no result ',
    'unknown trade.outcome_unknown',
  ])
    assert.equal(transientTapeRefusal(reason), true, reason);
  for (const reason of [
    'refused trade.price_band',
    'refused trade.insufficient_funds',
    'refused HTTP 400 validation',
    'refused HTTP 429 edge.rate_limited',
    'filled 0 of 0.5',
    '',
    undefined,
  ])
    assert.equal(transientTapeRefusal(reason), false, String(reason));
  // A few tries within about 17 s in all: past a stall of a few seconds, never long enough to hide a service that is down.
  assert.deepEqual(TAPE_RETRY_WAITS_MS, [2000, 5000, 10000]);
}

// 5d. The wait at the end of `history`: none while Edge says half its budget or more is left, until the window ends when
// less is, and the whole window after the last request when Edge said nothing. Readings come from every reply's headers;
// out-of-order replies keep the lowest remaining in a window, and a later window replaces an earlier one.
{
  const now = 1_000_000;
  const headers = (h) => new Headers(h);
  const reply = (remaining, reset = '40') =>
    readEdgeBudget(
      headers({ 'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': reset }),
      now - 2000,
    );
  assert.deepEqual(reply(5160), { limit: 6000, remaining: 5160, endsAt: now + 38_000 });
  assert.equal(readEdgeBudget(headers({ 'x-ratelimit-limit': '6000', 'x-ratelimit-reset': '40' }), now), null);
  assert.equal(readEdgeBudget(headers({ 'x-ratelimit-limit': '0', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }), now), null);
  assert.equal(readEdgeBudget(headers({ 'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': 'x', 'x-ratelimit-reset': '1' }), now), null);
  assert.equal(readEdgeBudget(headers({}), now), null);

  assert.equal(historyBudgetWait({ budget: reply(5160), lastEdgeAt: now - 2000, nowMs: now }), 0);
  assert.equal(historyBudgetWait({ budget: reply(3000), lastEdgeAt: now - 2000, nowMs: now }), 0);
  assert.equal(historyBudgetWait({ budget: reply(2999), lastEdgeAt: now - 2000, nowMs: now }), 38_000);
  assert.equal(historyBudgetWait({ budget: reply(0, '1'), lastEdgeAt: now - 2000, nowMs: now }), 0);
  assert.equal(historyBudgetWait({ budget: null, lastEdgeAt: now - 2000, nowMs: now }), HISTORY_EDGE_WINDOW_MS - 2000);
  assert.equal(historyBudgetWait({ budget: null, lastEdgeAt: 0, nowMs: now }), 0);

  // A slow reply counted first arrives last: the lower remaining in the same window stays.
  const counted2nd = reply(2998);
  const counted1st = reply(2999);
  assert.equal(laterEdgeBudget(laterEdgeBudget(null, counted2nd), counted1st), counted2nd);
  assert.equal(laterEdgeBudget(counted2nd, null), counted2nd);
  // A reply from the next window replaces the old window's low figure, and an old window's late reply does not return.
  const next = readEdgeBudget(headers({ 'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': '5990', 'x-ratelimit-reset': '60' }), now);
  const old = readEdgeBudget(headers({ 'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': '10', 'x-ratelimit-reset': '0' }), now);
  assert.equal(laterEdgeBudget(old, next), next);
  assert.equal(laterEdgeBudget(next, old), next);
}

// 6. Decimal helpers round-trip and refuse non-decimal text.
assert.equal(fromScaled(toScaled('0.00001')), '0.00001');
assert.equal(fromScaled(toScaled('65000')), '65000');
assert.equal(fromScaled(toScaledFloor('1069912.42670961408')), '1069912.42670961'); // balances can carry more than 8 places
for (const bad of ['1e3', '-1', '0x10', '1.123456789', '']) assert.throws(() => toScaled(bad), bad);

// 7. The walk is deterministic for a seed, differs across seeds and symbols, and stays in its band on its tick grid.
const cfg = { symbol: 'BTC/USDT', startScaled: toScaled('65000'), tickScaled: toScaled('0.01') };
const series = (seed, symbol = cfg.symbol) => {
  const w = createPriceWalk({ ...cfg, seed, symbol });
  return Array.from({ length: 500 }, () => w.next());
};
assert.deepEqual(series('1013'), series('1013'));
assert.notDeepEqual(series('1013'), series('1014'));
assert.notDeepEqual(series('1013'), series('1013', 'ETH/USDT'));
const lo = (cfg.startScaled * 8000n) / 10000n;
const hi = (cfg.startScaled * 12000n) / 10000n;
let moved = false;
let prev = cfg.startScaled;
for (const price of series('1013')) {
  assert.equal(price % cfg.tickScaled, 0n);
  assert.ok(price >= lo && price <= hi, `outside band: ${fromScaled(price)}`);
  assert.equal(typeof price, 'bigint');
  if (price !== prev) moved = true;
  prev = price;
}
assert.ok(moved, 'the walk never moved');
// Resuming from a saved step count reproduces the same series.
const a = createPriceWalk({ ...cfg, seed: '7' });
const b = createPriceWalk({ ...cfg, seed: '7' });
a.advance(40);
assert.equal(b.advance(40), a.current());
assert.equal(b.next(), a.next());
// A follower is quoted right after its leader, around the leader's book (failure it prevents: the TEST perp walked the
// spot series 420 steps behind, its bids sat more than the 50 bps market-open cap under the mark, and
// J-derivatives-03 #9's reverse open went unfilled on runs 640 and 641).
{
  const mk = (symbol) => ({ symbol });
  const prices = {
    A: {},
    B: { follows: 'A' },
    C: { follows: 'B' },
    X: { follows: 'gone' },
    L1: { follows: 'L2' },
    L2: { follows: 'L1' },
    S: { follows: 'S' },
  };
  const pairs = (list) => list.map(({ market, leader }) => [market.symbol, leader]);
  const order = (symbols) => pairs(quoteOrder(symbols.map(mk), prices));
  // The follower listed first still goes after its leader, and a chain resolves in leader order.
  assert.deepEqual(order(['C', 'B', 'A']), [
    ['A', null],
    ['B', 'A'],
    ['C', 'B'],
  ]);
  // The real pair, whatever order the markets come back in: the perp right after BTC/USDT.
  assert.deepEqual(pairs(quoteOrder(['BTC/USDT:USDT', 'BTC/USDT', 'ETH/USDT'].map(mk))), [
    ['BTC/USDT', null],
    ['BTC/USDT:USDT', 'BTC/USDT'],
    ['ETH/USDT', null],
  ]);
  // A leader not quoted in this run, a loop and a market naming itself: each is quoted, none centred on a missing mid.
  assert.deepEqual(order(['X']), [['X', null]]);
  assert.deepEqual(order(['B']), [['B', null]]);
  assert.deepEqual(order(['S']), [['S', null]]);
  assert.deepEqual(order(['L1', 'L2']), [
    ['L1', null],
    ['L2', 'L1'],
  ]);
  // The TEST perp's ladder after its leader jumped 25% up, placed while last cycle's quotes still rest. The matching
  // engine's self-trade prevention expires a standing quote, unfilled, when a new quote of the maker's meets it. Replayed
  // quote by quote, the book must keep a bid and an ask throughout (J-derivatives-06 #1, run 42411089854: a market long
  // found no ask between the maker's first new bid and its first new ask).
  {
    const ladderAt = (mid) =>
      buildLadder({
        mid: toScaled(mid),
        tick: toScaled('0.01'),
        lot: toScaled('0.0001'),
        minAmount: toScaled('0.0001'),
        minCost: toScaled('5'),
        levels: 3,
        halfSpreadBps: 6n,
        stepBps: 9n,
        levelNotional: toScaled('3000'),
      });
    const replay = (standing, placing) => {
      const book = standing.map((q) => ({ ...q }));
      const gaps = [];
      for (const q of placing) {
        const p = toScaled(q.price);
        for (let i = book.length - 1; i >= 0; i -= 1) {
          const o = book[i];
          const op = toScaled(o.price);
          if ((q.side === 'buy' && o.side === 'sell' && p >= op) || (q.side === 'sell' && o.side === 'buy' && p <= op)) book.splice(i, 1);
        }
        book.push(q);
        for (const side of ['buy', 'sell'])
          if (!book.some((o) => o.side === side)) gaps.push(`${side} side empty after ${q.side} ${q.price}`);
      }
      return gaps;
    };
    for (const [from, to] of [
      ['52000', '65000'],
      ['65000', '52000'],
    ]) {
      const standing = ladderAt(from).map((q, i) => ({ id: `old-${i}`, side: q.side, price: q.price }));
      const fresh = ladderAt(to);
      assert.deepEqual(replay(standing, placingOrder(fresh, standing)), [], `a jump from ${from} to ${to} keeps both sides`);
      // Every quote is still placed, once.
      assert.deepEqual(
        [...placingOrder(fresh, standing)].sort((a, b) => a.price.localeCompare(b.price)),
        [...fresh].sort((a, b) => a.price.localeCompare(b.price)),
      );
    }
    // Nothing standing, or no new quote meeting one: the ladder goes up as built.
    const calm = ladderAt('65000');
    assert.equal(placingOrder(calm, null), calm);
    assert.deepEqual(placingOrder(calm, []), calm);
    assert.deepEqual(
      placingOrder(
        calm,
        ladderAt('65001').map((q, i) => ({ id: `o${i}`, ...q })),
      ).length,
      calm.length,
    );
  }
  // A `move` counts as on the book only once the maker has logged quoting it, at or after the move was asked. A line
  // from before the move, another market's or another shift's, is not it (J-derivatives-04 #2 aimed from a book that
  // still carried the stop half's -0.30%, main run 42419522734).
  {
    const log = [
      '2026-11-07T22:12:43.900Z [TEST MARKET] BTC/USDT TEST PRICE mid 64800.97 USDT: 6/6 quotes resting',
      '2026-11-07T22:12:43.901Z [TEST MARKET] BTC/USDT TEST PRICE shift -30 bps quoted',
      '2026-11-07T22:12:56.100Z [TEST MARKET] BTC/USDC TEST PRICE shift 0 bps quoted',
      '2026-11-07T22:12:56.500Z [TEST MARKET] BTC/USDT TEST PRICE shift 0 bps quoted',
    ].join('\n');
    const asked = new Date('2026-11-07T22:12:44.600Z');
    assert.equal(shiftQuoted(log, 'BTC/USDT', 0n, asked), true);
    assert.equal(shiftQuoted(log, 'BTC/USDT', -30n, asked), false, 'quoted before the move was asked');
    assert.equal(shiftQuoted(log, 'BTC/USDT', 0n, new Date('2026-11-07T22:12:57Z')), false, 'not yet quoted');
    assert.equal(shiftQuoted(log, 'BTC/USDT', -1000n, asked), false, 'another shift');
    assert.equal(shiftQuoted(log.split('\n').slice(0, 3).join('\n'), 'BTC/USDT', 0n, asked), false, 'only another market');
    assert.equal(shiftQuoted('', 'BTC/USDT', 0n, asked), false);
  }
  // The leader's book mid, from the best bid and ask; an empty or unreadable side is no mid.
  assert.equal(bookMid({ bids: [['65000', '1']], asks: [['65001', '1']] }), toScaled('65000.5'));
  assert.equal(bookMid({ bids: [], asks: [['65001', '1']] }), null);
  assert.equal(bookMid({ bids: [['65000', '1']] }), null);
  assert.equal(bookMid(null), null);
  assert.equal(bookMid({ bids: [['1e3', '1']], asks: [['65001', '1']] }), null);
}

// 7b. A quote the price band refused goes in at the band's edge (as the order check names it), on the tick, nearer the
// book; a buy moved down keeps its notional. Anything else is left alone. The book J-portfolio-04 met on main (run 1247):
// the maker's own bids gone, a TEST buy resting at 52,074, its asks at 65,431.81, so svc-trade's band ran 52,848.24 to
// 64,592.29 and refused every maker bid at the walk's price.
{
  const grid = { tick: toScaled('0.01'), lot: toScaled('0.00001') };
  const band = { low: '52848.24', high: '64592.29', collar: '0.1' };
  const bid = { side: 'buy', level: 0, price: '65351.37', amount: '0.0459' };
  const edgedBid = bandEdgeQuote(bid, band, grid);
  assert.equal(edgedBid.price, '64592.29');
  assert.equal(edgedBid.side, 'buy');
  assert.equal(edgedBid.level, 0);
  // 65351.37 x 0.0459 = 2999.627883; at 64592.29 that needs 0.046439..., rounded up to the lot: 0.04644.
  assert.equal(edgedBid.amount, '0.04644');
  assert.ok(toScaled(edgedBid.price) * toScaled(edgedBid.amount) >= toScaled(bid.price) * toScaled(bid.amount));
  const ask = { side: 'sell', level: 1, price: '52000.5', amount: '0.1' };
  assert.deepEqual(bandEdgeQuote(ask, band, grid), { ...ask, price: '52848.24' });
  // An edge off the tick is moved inside the band: down for a buy, up for a sell.
  const offTick = { low: '52848.235', high: '64592.299' };
  assert.equal(bandEdgeQuote(bid, offTick, grid).price, '64592.29');
  assert.equal(bandEdgeQuote(ask, offTick, grid).price, '52848.24');
  // No band named, an edge that is not a plain decimal, or an edge that is not nearer the book: nothing to re-place.
  assert.equal(bandEdgeQuote(bid, null, grid), null);
  assert.equal(bandEdgeQuote(bid, {}, grid), null);
  assert.equal(bandEdgeQuote(bid, { high: '6.4e4' }, grid), null);
  assert.equal(bandEdgeQuote({ ...bid, price: '64000' }, band, grid), null);
  assert.equal(bandEdgeQuote({ ...ask, price: '60000' }, band, grid), null);
}

// 7c. A crossing meets only the maker's own level-0 quote: resting at the ladder's price and amount, and alone at the
// top of the book on that side. Anything at or ahead of it (run 42171557580, J-cex-spot-01 #7: a person's TEST buy one
// cent above the best bid, filled by test_taker's crossing) means no crossing.
{
  const bid0 = { side: 'buy', level: 0, price: '65000', amount: '0.046' };
  const bid1 = { side: 'buy', level: 1, price: '64941.5', amount: '0.046' };
  const ask0 = { side: 'sell', level: 0, price: '65078', amount: '0.046' };
  const plan = [bid0, bid1, ask0];
  const resting = [{ ...bid0 }, { ...bid1 }, { ...ask0 }];
  const book = { bids: [['65000', '0.046']], asks: [['65078.00', '0.04600']] };
  assert.equal(crossingQuote(plan, resting, 'sell', book), bid0);
  assert.equal(crossingQuote(plan, resting, 'buy', book), ask0);
  // A person's buy one cent above the maker's best bid: the sell would fill it first.
  assert.equal(crossingQuote(plan, resting, 'sell', { ...book, bids: [['65000.01', '0.1']] }), null);
  // A person's buy at the maker's price, queued first: the level's size is more than the maker's.
  assert.equal(crossingQuote(plan, resting, 'sell', { ...book, bids: [['65000', '0.146']] }), null);
  // The maker's quote part-filled: less than its amount at its price.
  assert.equal(crossingQuote(plan, resting, 'sell', { ...book, bids: [['65000', '0.02']] }), null);
  // The level-0 bid did not rest, or rests only at a band edge: no crossing, not a deeper bid.
  assert.equal(crossingQuote(plan, [{ ...bid1 }, { ...ask0 }], 'sell', { ...book, bids: [['64941.5', '0.046']] }), null);
  assert.equal(
    crossingQuote(plan, [{ ...bid0, price: '58000', amount: '0.0515' }], 'sell', { ...book, bids: [['58000', '0.0515']] }),
    null,
  );
  // No book read: no crossing.
  assert.equal(crossingQuote(plan, resting, 'sell', null), null);
  assert.equal(crossingQuote(plan, resting, 'buy', { bids: [], asks: [] }), null);
}

// 8. The ladder: bids below mid and asks above, on the tick grid, strictly ordered, sized above the market minimums.
const ladder = buildLadder({
  mid: toScaled('65000'),
  tick: toScaled('0.01'),
  lot: toScaled('0.00001'),
  minAmount: toScaled('0.00001'),
  minCost: toScaled('5'),
  levels: 3,
  halfSpreadBps: 6n,
  stepBps: 9n,
  levelNotional: toScaled('3000'),
});
assert.equal(ladder.length, 6);
const bids = ladder.filter((q) => q.side === 'buy').map((q) => toScaled(q.price));
const asks = ladder.filter((q) => q.side === 'sell').map((q) => toScaled(q.price));
assert.ok(
  bids.every((x, i) => x < toScaled('65000') && (i === 0 || x < bids[i - 1])),
  'bids must step down below mid',
);
assert.ok(
  asks.every((x, i) => x > toScaled('65000') && (i === 0 || x > asks[i - 1])),
  'asks must step up above mid',
);
for (const q of ladder) {
  assert.equal(toScaled(q.price) % toScaled('0.01'), 0n);
  assert.equal(toScaled(q.amount) % toScaled('0.00001'), 0n);
  assert.ok((toScaled(q.price) * toScaled(q.amount)) / toScaled('1') >= toScaled('5'), 'below minimum cost');
}

// The taker must alternate sides so it cannot drain one asset (it once bought forever and every order got 400).
assert.deepEqual([1, 2, 3, 4].map(crossingSide), ['buy', 'sell', 'buy', 'sell']);
// Each turn makes three crossings: its side at level 0, the other side at level 0, its side again at level 1. The bar's
// first trade, its open, is then strictly inside the bar, so an entry at that open reaches both a stop loss and a take
// profit 0.001% either side of it on the same bar (J-algo-dev-05 #3: with two legs the open was the bar's high or low,
// and an entry there was stopped out on its own bar; replay on main 1bff0b1, run 43710208806). Turns alternate sides,
// so the taker stays flat.
for (const n of [1, 2, 3, 4]) {
  const legs = crossingLegs(n);
  assert.deepEqual(
    legs.map((l) => [crossingSide(l.k), l.level]),
    [
      [crossingSide(n), 0],
      [crossingSide(n + 1), 0],
      [crossingSide(n), 1],
    ],
  );
  assert.equal(legs.at(-1).k + 1, n + 1, 'the next turn starts on the other side');
}
{
  const ladder = buildLadder({
    mid: toScaled('65000'),
    tick: toScaled('0.01'),
    lot: toScaled('0.00001'),
    minAmount: toScaled('0.00001'),
    minCost: toScaled('5'),
    levels: 3,
    halfSpreadBps: 6n,
    stepBps: 9n,
    levelNotional: toScaled('3000'),
  });
  for (const n of [1, 2]) {
    // The book as each leg meets it: a leg takes its level whole, so the next level on that side is the top after it.
    const resting = ladder.map((q) => ({ ...q }));
    const prices = [];
    for (const { k, level } of crossingLegs(n)) {
      const side = crossingSide(k);
      const want = side === 'buy' ? 'sell' : 'buy';
      const top = resting.filter((q) => q.side === want).sort((x, y) => x.level - y.level)[0];
      const book = {
        bids: want === 'buy' ? [[top.price, top.amount]] : [],
        asks: want === 'sell' ? [[top.price, top.amount]] : [],
      };
      const q = crossingQuote(ladder, resting, side, book, level);
      assert.ok(q, `turn ${n}: leg ${side} at level ${level} meets the maker's own quote`);
      prices.push(toScaled(q.price));
      resting.splice(resting.indexOf(top), 1);
    }
    const [open] = prices;
    const high = prices.reduce((a, b) => (a > b ? a : b));
    const low = prices.reduce((a, b) => (a < b ? a : b));
    const tenth = open / 100000n; // 0.001% of the entry
    assert.ok(
      high >= open + tenth && low <= open - tenth,
      `turn ${n}: open ${fromScaled(open)} lies inside high ${fromScaled(high)} and low ${fromScaled(low)}`,
    );
  }
}
// The taker crosses each market every sixth cycle, half the markets at a time, and BTC/USDT (the one the journeys run
// waits for) on the very first cycle.
const crossCycles = (symbol) => Array.from({ length: 20 }, (_, i) => i + 1).filter((c) => crossesOn(c, symbol));
assert.deepEqual(crossCycles('BTC/USDT'), [1, 7, 13, 19]);
assert.deepEqual(crossCycles('ETH/USDT'), [1, 7, 13, 19]);
assert.deepEqual(crossCycles('ETH/BTC'), [4, 10, 16]);
assert.deepEqual(crossCycles('BTC/USDT:USDT'), [4, 10, 16]);

// A restarted maker takes down first only the earlier run's quotes its new ladder would meet (#7110): a run that died
// mid-`move` left asks at 64,610 under a new ladder whose bids start at 65,296; the bid side's quotes were refused.
const fresh = [
  { side: 'buy', level: 0, price: '65296.7', amount: '0.04' },
  { side: 'sell', level: 0, price: '65375.11', amount: '0.04' },
  { side: 'buy', level: 1, price: '65237.9', amount: '0.09' },
  { side: 'sell', level: 1, price: '65433.91', amount: '0.09' },
];
const resting = [
  { id: 'old-ask-under-bid', side: 'sell', price: '64610.12' },
  { id: 'old-ask-at-bid', side: 'sell', price: '65296.7' },
  { id: 'old-ask-above', side: 'sell', price: '65300' },
  { id: 'old-bid-under', side: 'buy', price: '65200' },
  { id: 'old-bid-at-ask', side: 'buy', price: '65375.11' },
  { id: 'no-price', side: 'buy' },
];
assert.deepEqual(quotesInTheWay(resting, fresh), ['old-ask-under-bid', 'old-ask-at-bid', 'old-bid-at-ask']);
assert.deepEqual(quotesInTheWay(resting, []), []);
// A service restarting makes the stack guard refuse; the market waits that out (#7110), and only that refusal.
assert.equal(stackNotActive(new Error('refusing: selected local stack is not active (trade is not listening)')), true);
assert.equal(stackNotActive(new Error('refusing: some other guard')), false);
assert.equal(stackNotActive(new Error('ledger.insufficient_funds')), false);
assert.equal(stackNotActive(undefined), false);
assert.ok(STACK_INACTIVE_LIMIT_MS >= 60_000 && STACK_INACTIVE_LIMIT_MS <= 10 * 60_000);

console.log('local-test-market: guard and price-walk checks passed');

// 9. Supervision: status, restart ("ensure"), no accidental or second start, and exit logging.
// Everything runs under a throwaway HOME. The "market" here is a harmless node process whose command line looks like
// the real one (the script finds the market by its command line), and the one real child that ensure starts fails
// on its own because its Edge port is closed. Nothing touches ~/.intafaced or the running stack.
const freePort = () =>
  new Promise((ok) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => ok(port));
    });
  });
const waitFor = async (check, what, ms = 15000) => {
  for (let t = 0; t < ms; t += 100) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const fakeMarket = () => spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)', 'local-test-market.mjs', '__run'], { stdio: 'ignore' });
const deadPid = async () => {
  const c = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise((r) => c.on('exit', r));
  return c.pid;
};

const sup = mkdtempSync(join(tmpdir(), 'local-test-market-supervise-'));
const supState = join(sup, '.intafaced', 'local-test-stack');
const supRun = join(supState, 'run');
const recordsFile = join(supRun, 'processes.json');
// The maker's record, in the stack's one process record (local-test-facts.mjs stackRecords), or undefined.
const makerRecord = () => (existsSync(recordsFile) ? JSON.parse(readFileSync(recordsFile, 'utf8'))['market-maker'] : undefined);
const logFile = join(supState, 'logs', 'market.log');
const deadEdge = await freePort();
const fakes = [];
try {
  mkdirSync(supRun, { recursive: true });
  mkdirSync(join(supState, 'logs'), { recursive: true });
  writeFileSync(join(supState, 'LOCAL-TEST-STACK.json'), marker({ ports: { edge: 14500, closed: deadEdge } }));
  const setPid = (pid, extra = {}) => {
    const fake = fakes.find((child) => child.pid === pid);
    const startedAt = fake ? new Date(readProcessIdentity(pid).startedAt).toISOString() : '2026-10-14T00:00:00.000Z';
    writeFileSync(recordsFile, JSON.stringify({ 'market-maker': { pid, startedAt, ...(fake ? { argv: fake.spawnargs } : {}), ...extra } }));
  };

  // 9a. A stray word never starts a copy (`pnpm local:market status` once meant `start status`).
  let r = run(sup, ['start', 'status']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /unexpected argument "status"/);
  assert.equal(makerRecord(), undefined, 'a stray argument must not start the market');

  // 9b. status: never started -> off; died on its own -> DOWN (exit 1); alive and writing -> ok; alive but silent -> STALE (exit 1).
  r = run(sup, ['status']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not started/);
  // svc-market's own record is `market` in the same file: never the maker's. Failure it prevents: the first cut of the
  // one record keyed the maker `market`, so on CI the maker read svc-market as itself ("already running") and its stop
  // signalled svc-market (#8811, every journey shard red).
  writeFileSync(recordsFile, JSON.stringify({ market: { pid: process.pid, startedAt: new Date().toISOString() } }));
  r = run(sup, ['status']);
  assert.match(r.stdout, /not started/, "svc-market's record is not the maker's");
  r = run(sup, ['stop']);
  assert.match(r.stdout, /test market is not running/);
  assert.equal(JSON.parse(readFileSync(recordsFile, 'utf8')).market.pid, process.pid, "the maker's stop leaves svc-market's record");
  rmSync(recordsFile);
  setPid(await deadPid());
  r = run(sup, ['status']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /DOWN \(was running/);
  const fake = fakeMarket();
  fakes.push(fake);
  setPid(fake.pid);
  writeFileSync(logFile, '2026-10-14T00:00:00.000Z [TEST MARKET] BTC/USDT TEST PRICE mid 64000 USDT: 6/6 quotes resting\n');
  r = run(sup, ['status']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`ok \\(last log \\d+s ago\\).*pid ${fake.pid}`));
  const old = new Date(Date.now() - 3 * 60 * 1000);
  utimesSync(logFile, old, old);
  r = run(sup, ['status']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /STALE \(last log 3m ago/);
  // The same answer, as the stack's own status table asks for it.
  const st = marketStatus({ home: sup, now: Date.now() });
  assert.equal(st.state, 'stale');
  assert.equal(st.pid, fake.pid);
  assert.equal(marketStatus({ home: sup, now: old.getTime() + 119_000 }).state, 'ok');
  assert.equal(marketStatus({ home: sup, now: old.getTime() + 121_000 }).state, 'stale');
  // A maker started with a longer interval (the beta's LOCAL_STACK_MARKET_INTERVAL) is stale two minutes past its sleep.
  assert.equal(staleAfterMs(), 120_000);
  assert.equal(staleAfterMs(['--interval', '300']), 412_000);
  assert.deepEqual(startArgs(['--levels', '2'], {}), ['--levels', '2']);
  assert.deepEqual(startArgs([], { LOCAL_STACK_MARKET_INTERVAL: '300' }), ['--interval', '300']);
  assert.deepEqual(startArgs(['--interval', '9'], { LOCAL_STACK_MARKET_INTERVAL: '300' }), ['--interval', '9']);

  // 9c. Never twice: start and ensure see the running copy and leave its pid alone; a start already in progress also blocks.
  for (const cmd of ['start', 'ensure']) {
    r = run(sup, [cmd]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /already running/, cmd);
    assert.equal(makerRecord().pid, fake.pid, `${cmd} must not replace the running copy`);
  }
  writeFileSync(join(supRun, 'market.lock'), String(process.pid)); // held by a live process that is not the script
  setPid(await deadPid());
  r = run(sup, ['start']);
  assert.match(r.stdout, /another start is in progress/);
  r = run(sup, ['ensure']);
  assert.match(r.stdout, /another start is in progress/);
  rmSync(join(supRun, 'market.lock'));
  // A foreground run would fight the background copy for the same account's orders.
  setPid(fake.pid);
  r = run(sup, ['check']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /background test market is running/);

  // 9d. stop: ends the process and forgets it, so ensure then leaves it off.
  // PID reuse with the exact same argv must not authorize a signal.
  setPid(fake.pid, { startedAt: '2026-10-14T00:00:00.000Z' });
  r = run(sup, ['stop']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /already down; forgot it/);
  assert.equal(alive(fake.pid), true, 'a reused PID must not receive SIGTERM');
  setPid(fake.pid);
  r = run(sup, ['stop']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /test market stopped/);
  await waitFor(() => fake.exitCode !== null || fake.signalCode !== null, 'the stopped market to exit');
  assert.equal(makerRecord(), undefined);
  r = run(sup, ['ensure']);
  assert.match(r.stdout, /not started; leaving it off/);
  assert.equal(makerRecord(), undefined, 'ensure must not start a market that was never started or was stopped');
  // stop after it died on its own also forgets it.
  setPid(await deadPid());
  r = run(sup, ['stop']);
  assert.match(r.stdout, /already down; forgot it/);
  assert.equal(makerRecord(), undefined);

  // 9e. ensure restarts a market that was running and died, with the same options, and the new copy names why it ended.
  const dead = await deadPid();
  const args = ['--seed', '77', '--edge-url', `http://127.0.0.1:${deadEdge}`];
  setPid(dead, { args });
  r = run(sup, ['ensure']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /was running \(pid \d+\) and is not now; starting it again/);
  const rec = makerRecord();
  assert.notEqual(rec.pid, dead);
  assert.deepEqual(rec.args, args);
  await waitFor(
    () => existsSync(logFile) && /EXIT pid \d+ code/.test(readFileSync(logFile, 'utf8')),
    'the restarted market to log its exit',
  );
  const text = readFileSync(logFile, 'utf8');
  assert.match(text, /FATAL crashed:/, 'the cause is in the log, not lost');
  assert.match(text, new RegExp(`EXIT pid ${rec.pid} code 1: crashed`));
} finally {
  for (const f of fakes) if (alive(f.pid)) process.kill(f.pid, 'SIGKILL');
  rmSync(sup, { recursive: true, force: true });
}

// 9f. Exit logging: a signal, an uncaught exception and an unhandled rejection each leave an EXIT line with the cause.
const exitHome = mkdtempSync(join(tmpdir(), 'local-test-market-exit-'));
try {
  const exitLog = join(exitHome, 'logs', 'market.log');
  const child = (body) =>
    new Promise((done) => {
      const c = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import * as m from ${JSON.stringify(script)}; m.installExitLogging(${JSON.stringify(exitLog)}); ` +
            `console.log('ready'); setInterval(() => { if (m.STOP.requested) process.exit(0); }, 50); ${body}`,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let out = '';
      c.stdout.on('data', (d) => {
        out += d;
        if (out.includes('ready') && body === '') c.kill('SIGTERM');
      });
      c.on('exit', (code) => done(code));
    });
  assert.equal(await child(''), 0);
  let log = readFileSync(exitLog, 'utf8');
  assert.match(log, /received SIGTERM; stopping/);
  assert.match(log, /EXIT pid \d+ code 0: received SIGTERM/);
  rmSync(exitLog);
  assert.equal(await child('setTimeout(() => { throw new Error("boom-sync"); }, 100)'), 70);
  log = readFileSync(exitLog, 'utf8');
  assert.match(log, /uncaught exception: Error: boom-sync/);
  assert.match(log, /EXIT pid \d+ code 70: uncaught exception/);
  rmSync(exitLog);
  assert.equal(await child('setTimeout(() => { Promise.reject(new Error("boom-async")); }, 100)'), 71);
  log = readFileSync(exitLog, 'utf8');
  assert.match(log, /unhandled rejection: Error: boom-async/);
  assert.match(log, /EXIT pid \d+ code 71: unhandled rejection/);
} finally {
  rmSync(exitHome, { recursive: true, force: true });
}

console.log('local-test-market: supervision and exit-logging checks passed');

// `move`: a percent becomes whole basis points within -50% to +100%; the walk mid moves by it, floored to the tick.
assert.equal(parseShift('+2%'), 200n);
assert.equal(parseShift('-6%'), -600n);
assert.equal(parseShift('0.5%'), 50n);
assert.equal(parseShift('0%'), 0n);
assert.equal(parseShift('-50%'), -5000n);
assert.equal(parseShift('-51%'), null);
assert.equal(parseShift('101%'), null);
assert.equal(parseShift('2'), null);
assert.equal(parseShift('1.234%'), null);
assert.equal(parseShift(undefined), null);
assert.equal(shiftedMid(toScaled('1'), 200n, toScaled('0.0001')), toScaled('1.02'));
assert.equal(shiftedMid(toScaled('65000'), -600n, toScaled('0.01')), toScaled('61100'));
assert.equal(shiftedMid(toScaled('1.00005'), 0n, toScaled('0.0001')), toScaled('1.00005'));
assert.equal(shiftedMid(toScaled('1'), undefined, toScaled('0.0001')), toScaled('1'));

// A held market is not quoted (no new ladder, no crossing); every other market is. The hold is in force only once a
// cycle that started after it was asked for has passed the market by (J-cex-spot-03 #8, #7490).
{
  const holds = new Map([['BTC/USDT', 1_000]]);
  assert.equal(quotesThisCycle('BTC/USDT', holds, 2_000), false);
  assert.equal(quotesThisCycle('ETH/USDT', holds, 2_000), true);
  assert.equal(quotesThisCycle('BTC/USDT', new Map(), 2_000), true);
  // A hold left set (a worker killed mid-step runs no release) lapses on its own, but never inside one step's 90 s.
  assert.ok(HOLD_MAX_MS > 90_000);
  assert.equal(quotesThisCycle('BTC/USDT', holds, 1_000 + 90_000), false);
  assert.equal(quotesThisCycle('BTC/USDT', holds, 1_000 + HOLD_MAX_MS + 1), true);
  assert.equal(holdTaken({}, 'BTC/USDT', 1_000), false);
  assert.equal(holdTaken({ 'BTC/USDT': 999 }, 'BTC/USDT', 1_000), false);
  assert.equal(holdTaken({ 'BTC/USDT': 1_000 }, 'BTC/USDT', 1_000), false);
  assert.equal(holdTaken({ 'BTC/USDT': 1_001 }, 'BTC/USDT', 1_000), true);
  assert.equal(holdTaken({ 'ETH/USDT': 2_000 }, 'BTC/USDT', 1_000), false);
}

// A still market (the journeys' default, project-state #2065): the walk does not step and nothing crosses, so a price
// read twice in one step reads the same unless someone traded. A `move` still shifts it. A still request left set (a
// killed run) lapses on its own, but never inside one journey file's hour.
{
  const tick = toScaled('0.01');
  const walk = () => createPriceWalk({ seed: 's', symbol: 'BTC/USDT', startScaled: toScaled('65000'), tickScaled: tick });
  const still = walk();
  const mids = Array.from({ length: 5 }, () => walkedMid(still, { still: true, shift: undefined, tick }));
  assert.deepEqual(new Set(mids).size, 1, 'a still cycle quotes the same mid every time');
  assert.equal(still.steps, 0);
  assert.equal(walkedMid(still, { still: true, shift: 100n, tick }), shiftedMid(mids[0], 100n, tick));
  const live = walk();
  const moving = Array.from({ length: 5 }, () => walkedMid(live, { still: false, shift: undefined, tick }));
  assert.ok(new Set(moving).size > 1, 'a live cycle steps the walk (the walk never freezes)');
  assert.equal(live.steps, 5);
  assert.equal(stillThisCycle(null, 2_000), false);
  assert.equal(stillThisCycle({}, 2_000), false);
  assert.equal(stillThisCycle({ askedAt: 1_000 }, 2_000), true);
  assert.ok(STILL_MAX_MS >= 3_600_000);
  assert.equal(stillThisCycle({ askedAt: 1_000 }, 1_000 + STILL_MAX_MS), true);
  assert.equal(stillThisCycle({ askedAt: 1_000 }, 1_000 + STILL_MAX_MS + 1), false);
  // The taker crosses on its turn in a live cycle and never in a still one (CI review on #7969: a shadowed name made it
  // read a set of quotes, always truthy, so it never crossed in either mode).
  const turn = [1, 2, 3, 4, 5, 6, 7].find((c) => crossesOn(c, 'BTC/USDT'));
  assert.ok(turn);
  assert.equal(takerCrosses({ still: false, cross: undefined, rested: 6, cycle: turn, symbol: 'BTC/USDT' }), true);
  assert.equal(takerCrosses({ still: true, cross: undefined, rested: 6, cycle: turn, symbol: 'BTC/USDT' }), false);
  assert.equal(takerCrosses({ still: false, cross: false, rested: 6, cycle: turn, symbol: 'BTC/USDT' }), false);
  assert.equal(takerCrosses({ still: false, cross: undefined, rested: 0, cycle: turn, symbol: 'BTC/USDT' }), false);
  // Off its turn, a market crosses when its last crossing was in an earlier UTC minute, so every live minute trades
  // (#8390: on a loaded runner the turn alone left half the 1m bars of BTC/USDT without a trade).
  const off = [1, 2, 3, 4, 5, 6, 7].find((c) => !crossesOn(c, 'BTC/USDT'));
  const minute = 1_800_000_000_000 - (1_800_000_000_000 % 60_000);
  assert.equal(missedMinute(undefined, minute + 5_000), false);
  assert.equal(missedMinute(minute + 1_000, minute + 59_999), false);
  assert.equal(missedMinute(minute + 59_000, minute + 60_000), true);
  assert.equal(
    takerCrosses({ still: false, rested: 6, cycle: off, symbol: 'BTC/USDT', nowMs: minute + 30_000, lastCrossMs: minute + 1_000 }),
    false,
  );
  assert.equal(
    takerCrosses({ still: false, rested: 6, cycle: off, symbol: 'BTC/USDT', nowMs: minute + 61_000, lastCrossMs: minute + 1_000 }),
    true,
  );
  assert.equal(takerCrosses({ still: false, rested: 6, cycle: off, symbol: 'BTC/USDT', nowMs: minute + 61_000 }), false);
  assert.equal(
    takerCrosses({ still: true, rested: 6, cycle: off, symbol: 'BTC/USDT', nowMs: minute + 61_000, lastCrossMs: minute }),
    false,
  );
  assert.equal(
    takerCrosses({ still: false, cross: false, rested: 6, cycle: off, symbol: 'BTC/USDT', nowMs: minute + 61_000, lastCrossMs: minute }),
    false,
  );
  // `still` and `live` return only on a cycle of the running maker that started after the ask and runs that way.
  assert.equal(stillTaken(null, { still: true, askedAt: 1_000, pid: 7 }), false);
  assert.equal(stillTaken({ pid: 7, startedAt: 1_000, still: true }, { still: true, askedAt: 1_000, pid: 7 }), false);
  assert.equal(stillTaken({ pid: 8, startedAt: 2_000, still: true }, { still: true, askedAt: 1_000, pid: 7 }), false);
  assert.equal(stillTaken({ pid: 7, startedAt: 2_000, still: false }, { still: true, askedAt: 1_000, pid: 7 }), false);
  assert.equal(stillTaken({ pid: 7, startedAt: 2_000, still: true }, { still: true, askedAt: 1_000, pid: 7 }), true);
  assert.equal(stillTaken({ pid: 7, startedAt: 2_000 }, { still: false, askedAt: 1_000, pid: 7 }), true);
}

// A maker restart is ready only once its newest run has quoted every market it named, the perpetual (quoted last) too.
{
  const T = (line) => `2026-11-07T13:32:40.000Z [TEST MARKET] ${line}`;
  const older = [
    T('LOCAL TEST MARKET — TEST PRICES, not a market feed, not real money. seed=7, requote every 3s'),
    T('BTC/USDT: TEST PRICE reference 65000 USDT, walking from step 1 at 65000'),
    T('BTC/USDT TEST PRICE mid 65000 USDT: 6/6 quotes resting'),
  ];
  const start = [
    T('LOCAL TEST MARKET — TEST PRICES, not a market feed, not real money. seed=7, requote every 3s'),
    T('BTC/USDT: TEST PRICE reference 65000 USDT, walking from step 40 at 65100'),
    T("BTC/USDT:USDT: quoted around the BTC/USDT book's mid each cycle"),
  ];
  assert.deepEqual(unquotedMarkets(''), { announced: [], waiting: [] });
  assert.deepEqual(unquotedMarkets(older.slice(0, 1).join('\n')), { announced: [], waiting: [] });
  // The newest run counts, not an older one's quotes still in the log.
  assert.deepEqual(unquotedMarkets([...older, ...start].join('\n')), {
    announced: ['BTC/USDT', 'BTC/USDT:USDT'],
    waiting: ['BTC/USDT', 'BTC/USDT:USDT'],
  });
  const spot = T('BTC/USDT TEST PRICE mid 65100 USDT: 6/6 quotes resting');
  assert.deepEqual(unquotedMarkets([...older, ...start, spot].join('\n')).waiting, ['BTC/USDT:USDT']);
  // A cycle that rested nothing on the perpetual is not quoted yet.
  const none = T('BTC/USDT:USDT TEST PRICE mid 65100 USDT: 0/6 quotes resting; last refusal 400');
  assert.deepEqual(unquotedMarkets([...older, ...start, spot, none].join('\n')).waiting, ['BTC/USDT:USDT']);
  const perp = T('BTC/USDT:USDT TEST PRICE mid 65100 USDT: 6/6 quotes resting');
  assert.deepEqual(unquotedMarkets([...older, ...start, spot, none, perp].join('\n')).waiting, []);
}

// `stop` waits for the market to exit and never reports success while it runs (#7485). On main run 42408792979, shard
// 30, the market took longer than the old 20 s to stop; `stop` said "still cancelling orders" and exited 0, and the
// next setup command refused, so the shard's 8 journeys sent no report. A virtual clock keeps this fast.
{
  const { waitForExit, STOP_CAP_MS } = await import('./local-test-market.mjs');
  const clock = () => {
    let t = 0;
    return { now: () => t, pause: async (ms) => void (t += ms) };
  };
  // A market that needs 40 s, as shard 30's did, longer than the old 20 s wait: `stop` succeeds once it has exited.
  {
    const c = clock();
    const exitsAt = 40_000;
    assert.equal(await waitForExit(() => c.now() < exitsAt, { now: c.now, pause: c.pause }), true, 'a 40 s stop is waited out');
    assert.ok(c.now() >= exitsAt && c.now() < exitsAt + 1_000, 'and returns within a poll of the exit');
  }
  // A market that never exits: the wait ends at the cap and says so, never success.
  {
    const c = clock();
    assert.equal(await waitForExit(() => true, { now: c.now, pause: c.pause }), false, 'a market that never exits is not stopped');
    assert.ok(c.now() >= STOP_CAP_MS && c.now() < STOP_CAP_MS + 1_000, 'the wait ends at the cap');
  }
  // One already gone needs no wait.
  {
    const c = clock();
    assert.equal(await waitForExit(() => false, { now: c.now, pause: c.pause }), true);
    assert.equal(c.now(), 0);
  }
  // The cap stays above shard 30's 40 s with margin, and under the 120 s a journey's tool() allows a stack tool.
  assert.ok(STOP_CAP_MS >= 80_000 && STOP_CAP_MS < 120_000, `the stop cap is ${STOP_CAP_MS} ms`);
  console.log('local-test-market: stop waits for the market to exit, up to its cap, and fails by name after it');
}

// The `stop` command itself: when the wait fails, it exits non-zero and names the pid; it never prints success. The
// planted market ignores SIGTERM, and the command runs on a clock that moves 30 s each time it is read, so its 90 s wait
// runs out in a moment; nothing else in the command reads the clock.
{
  const home = mkdtempSync(join(tmpdir(), 'local-test-market-stop-'));
  const st = join(home, '.intafaced', 'local-test-stack');
  mkdirSync(join(st, 'run'), { recursive: true });
  mkdirSync(join(st, 'logs'), { recursive: true });
  writeFileSync(join(st, 'LOCAL-TEST-STACK.json'), marker());
  const fastClock = `data:text/javascript,${encodeURIComponent('const real = Date.now; let skew = 0; Date.now = () => real() + (skew += 30_000);')}`;
  const stubborn = spawn(
    process.execPath,
    ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e3)", 'local-test-market.mjs', '__run'],
    { stdio: 'ignore' },
  );
  try {
    await once(stubborn, 'spawn');
    const id = readProcessIdentity(stubborn.pid);
    const rec = {
      pid: stubborn.pid,
      startedAt: new Date(id.startedAt).toISOString(),
      argv: stubborn.spawnargs,
      kernelStart: id.kernelStart,
    };
    writeFileSync(join(st, 'run', 'processes.json'), JSON.stringify({ 'market-maker': rec }));
    const r = spawnSync(process.execPath, ['--import', fastClock, script, 'stop'], {
      env: { ...process.env, HOME: home },
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`pid ${stubborn.pid} is still cancelling orders after 90 s; it has not stopped`));
    assert.doesNotMatch(r.stdout, /stopped/, 'no success line while it runs');
    assert.equal(stubborn.exitCode, null, 'the market is still running');
    assert.equal(
      JSON.parse(readFileSync(join(st, 'run', 'processes.json'), 'utf8'))['market-maker']?.pid,
      stubborn.pid,
      'a stop that did not stop keeps the record',
    );
  } finally {
    stubborn.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
  }
  console.log('local-test-market: a stop that times out exits non-zero by name');
}

// The cycle record (writeCycleRecord) and the journeys' reader of it (apps/customer/tests/real-app/market.mjs): what the
// world restore and J-derivatives-04 wait on in place of the log's wording (docs/runbooks/harness-rewrite-plan.md, piece 1).
{
  const { writeCycleRecord, parseShift: makerParse } = await import('./local-test-market.mjs');
  const harness = await import('../../apps/customer/tests/real-app/market.mjs');
  const { unsettled, shiftQuotedIn, parseShift: journeyParse, makerSettled } = harness;

  // Written whole: a reader sees the old record or the new one, never part of one.
  const dir = mkdtempSync(join(tmpdir(), 'ltm-cycle-'));
  const p = { runDir: join(dir, 'run'), cycleFile: join(dir, 'run', 'market-cycle.json') };
  const quoted = (shiftBps = '0', resting = 6) => ({ held: false, resting, ladder: 6, shiftBps });
  const rec = {
    pid: 41,
    runId: 'abc',
    cycle: 3,
    startedAt: 2_000,
    endedAt: 2_500,
    markets: { 'BTC/USDT': quoted(), 'BTC/USDT:USDT': quoted(null) },
  };
  writeCycleRecord(p, rec);
  assert.deepEqual(JSON.parse(readFileSync(p.cycleFile, 'utf8')), rec);
  assert.equal(existsSync(`${p.cycleFile}.${process.pid}.tmp`), false, 'no temporary file left');
  rmSync(dir, { recursive: true, force: true });

  // Settled: the running maker's whole cycle, started at or after `since`, with every market quoting, unheld, unshifted.
  assert.deepEqual(unsettled(rec, { since: 2_000, pid: 41 }), []);
  assert.deepEqual(unsettled(null, { since: 0, pid: 41 }), ['no whole cycle of the running maker yet']);
  assert.deepEqual(unsettled(rec, { since: 0, pid: 42 }), ['no whole cycle of the running maker yet'], 'an earlier run');
  assert.match(unsettled(rec, { since: 2_001, pid: 41 })[0], /^no cycle started since /, 'a cycle from before the restore');
  const shifted = { ...rec, markets: { ...rec.markets, 'BTC/USDT': quoted('-30') } };
  assert.deepEqual(unsettled(shifted, { since: 0, pid: 41 }), ['BTC/USDT still shifted -30 bps']);
  const held = { ...rec, markets: { ...rec.markets, 'BTC/USDT': { held: true } } };
  assert.deepEqual(unsettled(held, { since: 0, pid: 41 }), ['BTC/USDT held']);
  const empty = { ...rec, markets: { ...rec.markets, 'BTC/USDT:USDT': quoted(null, 0) } };
  assert.deepEqual(unsettled(empty, { since: 0, pid: 41 }), ['BTC/USDT:USDT not quoting']);
  assert.deepEqual(unsettled({ ...rec, markets: {} }, { since: 0, pid: 41 }), ['no market in its newest cycle']);

  // The wait returns as soon as a settled cycle is read, and says what was left when its time runs out.
  const seq = [shifted, rec];
  assert.deepEqual(await makerSettled({ since: 0, pause: 1, read: () => seq.shift() ?? rec, pid: () => 41 }), []);
  assert.deepEqual(await makerSettled({ since: 0, ms: 5, pause: 1, read: () => held, pid: () => 41 }), ['BTC/USDT held']);

  // A shift is quoted once a cycle that started at or after the move quoted it; a Date works as ms does.
  const at = { symbol: 'BTC/USDT', pid: 41 };
  assert.equal(shiftQuotedIn(shifted, { ...at, bps: -30n, since: 2_000 }), true);
  assert.equal(shiftQuotedIn(shifted, { ...at, bps: -30n, since: new Date(2_000) }), true);
  assert.equal(shiftQuotedIn(shifted, { ...at, bps: -30n, since: 2_001 }), false, 'quoted before the move was asked');
  assert.equal(shiftQuotedIn(shifted, { ...at, bps: 0n, since: 0 }), false, 'another shift');
  assert.equal(shiftQuotedIn(rec, { ...at, bps: 0n, since: 0 }), true, 'asking for the shift already quoted does not wait forever');
  assert.equal(shiftQuotedIn(held, { ...at, bps: 0n, since: 0 }), false, 'a held market quoted nothing');
  assert.equal(shiftQuotedIn(shifted, { ...at, pid: 42, bps: -30n, since: 0 }), false, 'another run');
  const bare = { ...rec, markets: { ...rec.markets, 'BTC/USDT': quoted('-30', 0) } };
  assert.equal(shiftQuotedIn(bare, { ...at, bps: -30n, since: 0 }), false, 'chosen but nothing rests at it');
  const { shiftQuoted: waitShift } = harness;
  await assert.rejects(waitShift('BTC/USDT', null, 0, { what: '1.234%' }), /BTC\/USDT: 1\.234% is not a TEST price shift/);
  await assert.rejects(
    waitShift('BTC/USDT', -30n, 0, { ms: 5, pause: 1, read: () => rec, pid: () => 41, what: '-0.30%' }),
    /never quoted BTC\/USDT -0\.30% within 0\.005 s of the move/,
  );
  await waitShift('BTC/USDT', -30n, 0, { pause: 1, read: () => shifted, pid: () => 41 });

  // The journeys' parseShift is the maker's rule.
  for (const t of ['+2%', '-6%', '0.5%', '0%', '-50%', '-51%', '101%', '100%', '2', '1.234%', ' -0.30% ', '-1.25%', '', undefined])
    assert.equal(journeyParse(t), makerParse(t), `parseShift(${JSON.stringify(t)})`);
  console.log('local-test-market: the cycle record, and the journeys wait on it, not on the log');
}

// Custody off (OWNER 226, OWNER 288): on a stack whose svc-ledger runs LEDGER_CUSTODY_LAYER off, nothing that quotes,
// trades, funds (a `local:fund` deposit to the maker's or taker's account) or writes tape history starts; each command
// says so and exits 0, so the journeys setup goes on. The edge is a closed port, so a fault here reaches nothing real.
{
  const offHome = mkdtempSync(join(tmpdir(), 'local-test-market-custody-'));
  const offState = join(offHome, '.intafaced', 'local-test-stack');
  const edgeUrl = 'http://127.0.0.1:9';
  try {
    mkdirSync(join(offState, 'run'), { recursive: true });
    writeFileSync(join(offState, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 9 } }));
    writeFileSync(join(offState, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'off' } }));
    for (const cmd of ['start', 'check', 'history', 'ensure']) {
      const r = spawnSync(process.execPath, [script, cmd, '--edge-url', edgeUrl], {
        env: { ...process.env, HOME: offHome },
        encoding: 'utf8',
        timeout: 30_000,
      });
      assert.equal(r.status, 0, `${cmd}: ${r.stderr}`);
      assert.match(r.stdout, /custody off|LEDGER_CUSTODY_LAYER off/, cmd);
      assert.match(r.stdout, cmd === 'history' ? /no TEST chart history written/ : /TEST market maker not started/, cmd);
    }
    assert.equal(
      JSON.parse(readFileSync(join(offState, 'run', 'processes.json'), 'utf8'))['market-maker'],
      undefined,
      'no maker was started',
    );
    assert.equal(existsSync(join(offState, 'market-accounts.json')), false, 'no maker account was made or funded');
    assert.equal(existsSync(join(offState, 'logs', 'market.log')), false, 'nothing ran to log');
    // The stack's status table says why it is off, not "not started", which reads as a fault to start.
    assert.deepEqual(marketStatus({ home: offHome }), { state: 'off', pid: null, ageMs: null, text: MARKET_OFF_CUSTODY_OFF });
    writeFileSync(join(offState, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'on' } }));
    assert.equal(marketStatus({ home: offHome }).text, 'not started (pnpm local:market)');
  } finally {
    rmSync(offHome, { recursive: true, force: true });
  }
  console.log('local-test-market: with custody off nothing quotes, trades, funds or writes history');
}

// 10. A stop request ends start-up funding before the next transfer (#8312): a SIGTERM during funding used to wait for
// every `local:fund` call, about 35 s for ten, because the funding loop never read STOP.requested.
{
  const { ensureFunds, STOP } = await import('./local-test-market.mjs');
  const empty = { json: { balances: {} } };
  const fakeClient = () => {
    const calls = [];
    return { calls, account: { userId: 'u-test' }, http: async (method, route) => (calls.push(`${method} ${route}`), empty) };
  };
  const assets = ['USDT', 'BTC', 'ETH'];
  try {
    // Stop already asked: no balance read and no transfer.
    STOP.requested = true;
    const before = fakeClient();
    const funded = [];
    await ensureFunds(before, 'maker', assets, 1, { fund: (...a) => (funded.push(a), { status: 0 }) });
    assert.deepEqual(funded, [], 'a stop asked before funding makes no local:fund call');
    assert.deepEqual(before.calls, [], 'and reads no balance');

    // Stop asked while the first transfer runs: that one finishes, no later one starts.
    STOP.requested = false;
    const during = fakeClient();
    const order = [];
    await ensureFunds(during, 'maker', assets, 1, {
      fund: (_user, asset) => {
        order.push(asset);
        STOP.requested = true;
        return { status: 0 };
      },
    });
    assert.deepEqual(order, ['USDT'], 'a stop during the first transfer ends funding before the second');

    // No stop: every asset short of its target gets its one transfer (the guard does not skip real work).
    STOP.requested = false;
    const all = [];
    await ensureFunds(fakeClient(), 'taker', assets, 10, { fund: (_u, asset) => (all.push(asset), { status: 0 }) });
    assert.deepEqual(all, assets, 'without a stop each short asset is funded');
  } finally {
    STOP.requested = false;
  }
  console.log('local-test-market: a stop during start-up funding ends it before the next transfer');
}
