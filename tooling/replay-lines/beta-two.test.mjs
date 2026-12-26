/**
 * Planted unit & invariant tests for `beta-two.mjs` (both beta-switch sentences):
 *   1. Strict causality (ZERO look-ahead): future crash days NEVER leak into earlier worst-day or worst-week scenarios.
 *   2. Exact worst-day + overnight gap math matching `apps/customer/src/next/base/worst-day.ts`.
 *   3. Exact worst-day vs worst-week vs ordinary-week divergence on a gradual 7-day bleed.
 *   4. Exact smallest-cut solver: picks cheapest single trade, snaps >=85% to 100% full close, falls back to uniform pool cut.
 *   5. Sentence 1 ("BTC has no stop"): planted crash -> helps; planted wick-and-bounce -> hurts with tight `proposeStop`.
 *   6. Sentence 2 ("which trade to shrink"): planted multi-trade crash -> smallest cut avoids liquidation and survives!
 *   7. Exact zero-trigger identity: when a sentence never speaks (`spokenCount === 0`), `cautiousDelta === 0n && generousDelta === 0n`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarginTiers, parseDec, ZERO } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import {
  buildDailyIndex,
  causalHistoricalScenario,
  causalWorstDayMove,
  evaluateBestCutBasis,
  evaluateBetaTwoOnAccount,
  evaluateNoStopWorstDay,
  solveBestCutExact,
} from './beta-two.mjs';
import {
  buildReportFromBetaTwoRollups,
  createBetaTwoRollup,
  finalizeBetaTwoRollup,
  foldBetaTwoIntoRollup,
  renderBetaTwoMarkdown,
} from './beta-two-rollup.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const BASE_T0 = Date.UTC(2026, 6, 1, 0, 0, 0); // 2026-07-01

function makeMarkets() {
  return new Map([
    ['BTC', { coin: 'BTC', maxLeverage: 40, tiers: buildMarginTiers([{ from: '0', maxLeverage: 40 }], 40) }],
    ['SOL', { coin: 'SOL', maxLeverage: 20, tiers: buildMarginTiers([{ from: '0', maxLeverage: 20 }], 20) }],
  ]);
}

function flatDailyBars(startDayMs, count, price = '100', overrides = {}) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const t = startDayMs + i * DAY_MS;
    const ov = overrides[i] ?? {};
    rows.push([t, ov.o ?? price, ov.h ?? price, ov.l ?? price, ov.c ?? price]);
  }
  return rows;
}

test('Planted B1: strict causality — a future -40% crash day NEVER leaks into earlier worst-day or worst-week', () => {
  // 20 flat days (-2% intraday max) followed by a -40% crash on day 25
  const bars = flatDailyBars(BASE_T0, 30, '100', {
    5: { o: '100', h: '101', l: '95', c: '99' }, // -5% drop on day 5
    25: { o: '100', h: '100', l: '60', c: '62' }, // -40% crash on day 25 (FUTURE relative to day 15!)
  });
  const candles = normalizeCandles({ BTC: { '1d': bars } });
  const idx = buildDailyIndex(candles);

  // At day 15: MUST see only -5% (day 5), NOT day 25's -40%!
  const wdBefore = causalWorstDayMove(idx, 'BTC', 'long', BASE_T0 + 15 * DAY_MS + 6 * HOUR_MS);
  assert.equal(wdBefore.source, 'worst-day');
  assert.equal(wdBefore.move, parseDec('0.05'));

  // At day 25 noon: day 25 is NOT finished yet -> STILL must see only -5%!
  const wdSameDay = causalWorstDayMove(idx, 'BTC', 'long', BASE_T0 + 25 * DAY_MS + 12 * HOUR_MS);
  assert.equal(wdSameDay.move, parseDec('0.05'));

  // At day 26: day 25 is now completed -> sees -40%!
  const wdAfter = causalWorstDayMove(idx, 'BTC', 'long', BASE_T0 + 26 * DAY_MS + HOUR_MS);
  assert.equal(wdAfter.move, parseDec('0.4'));
});

test('Planted B2: overnight gap down between consecutive daily closes is captured exactly like worst-day.ts', () => {
  const bars = flatDailyBars(BASE_T0, 12, '100', {
    4: { o: '100', h: '100', l: '99', c: '100' },
    5: { o: '90', h: '92', l: '85', c: '88' }, // gapped from prevClose=100 down to low=85 -> -15%, not (90-85)/90 = -5.56%!
  });
  const candles = normalizeCandles({ BTC: { '1d': bars } });
  const idx = buildDailyIndex(candles);
  const wd = causalWorstDayMove(idx, 'BTC', 'long', BASE_T0 + 11 * DAY_MS);
  assert.equal(wd.source, 'worst-day');
  assert.equal(wd.move, parseDec('0.15'));
});

test('Planted B3: worst-week captures a multi-day -28% bleed even when every single day only fell -4%', () => {
  // 20 days: days 2..9 each drop 4% cumulatively (~-28% over 7 days, only -4% per single day!)
  const overrides = {};
  let px = 100;
  for (let d = 2; d <= 9; d += 1) {
    const next = +(px * 0.96).toFixed(4);
    overrides[d] = { o: String(px), h: String(px), l: String(next), c: String(next) };
    px = next;
  }
  for (let d = 10; d < 25; d += 1) {
    overrides[d] = { o: String(px), h: String(px), l: String(px), c: String(px) };
  }
  const candles = normalizeCandles({ BTC: { '1d': flatDailyBars(BASE_T0, 25, '100', overrides) } });
  const idx = buildDailyIndex(candles);
  const atMs = BASE_T0 + 22 * DAY_MS;
  const open = [{ coin: 'BTC', size: parseDec('1'), mark: parseDec('100') }];

  const daySc = causalHistoricalScenario(idx, open, atMs, 'worst-day');
  const wkSc = causalHistoricalScenario(idx, open, atMs, 'worst-week');
  assert.equal(daySc.status, 'fall');
  assert.equal(wkSc.status, 'fall');
  // Worst single day is ~4%; worst 7-day rolling window is >25%!
  assert.ok(daySc.headlineMove <= parseDec('0.05'), `expected <=5% worst-day, got ${daySc.headlineMove}`);
  assert.ok(wkSc.headlineMove >= parseDec('0.25'), `expected >=25% worst-week, got ${wkSc.headlineMove}`);
});

test('Planted B4: solveBestCutExact picks cheapest single trade, snaps >=85% to 100%, and falls back to uniform pool cut', () => {
  const marketMap = makeMarkets();

  // Case 1: Two longs (BTC $10k + SOL $10k) on $2,200 equity; SOL drops 25%, BTC drops 5% -> cutting SOL saves far cheaper than BTC!
  const open = [
    { coin: 'BTC', size: parseDec('0.1'), mark: parseDec('100000') }, // $10,000 notional
    { coin: 'SOL', size: parseDec('100'), mark: parseDec('100') }, // $10,000 notional
  ];
  const scenarioPrices = new Map([
    ['BTC', parseDec('95000')], // -5% ($500 loss)
    ['SOL', parseDec('75')], // -25% ($2,500 loss -> total $3,000 > $2,200 equity -> LIQUIDATES!)
  ]);
  const res = solveBestCutExact(open, parseDec('2200'), scenarioPrices, marketMap, 5, null);
  assert.equal(res.status, 'cut');
  assert.equal(res.plan.kind, 'single');
  assert.equal(res.plan.coin, 'SOL');
  assert.ok(res.plan.shareBps < 8500, `expected partial cut <85%, got ${res.plan.shareBps} bps`);

  // Case 2: Near-full snap — 1 long SOL $10k on $1,000 equity facing -70% crash requires cutting >85% -> snaps to 100% full close!
  const solo = [{ coin: 'SOL', size: parseDec('100'), mark: parseDec('100') }];
  const resSnap = solveBestCutExact(solo, parseDec('1000'), new Map([['SOL', parseDec('30')]]), marketMap, 5, null);
  assert.equal(resSnap.status, 'cut');
  assert.equal(resSnap.plan.kind, 'single');
  assert.equal(resSnap.plan.shareBps, 10_000);
  assert.equal(resSnap.plan.snappedFull, true);

  // Case 3: Uniform pool fallback — BOTH BTC and SOL are $20k each on $2,000 equity facing -30% crash; closing 100% of one still loses $6k > $2k!
  const bothHuge = [
    { coin: 'BTC', size: parseDec('0.2'), mark: parseDec('100000') },
    { coin: 'SOL', size: parseDec('200'), mark: parseDec('100') },
  ];
  const resPool = solveBestCutExact(
    bothHuge,
    parseDec('2000'),
    new Map([
      ['BTC', parseDec('70000')],
      ['SOL', parseDec('70')],
    ]),
    marketMap,
    5,
    null,
  );
  assert.equal(resPool.status, 'cut');
  assert.equal(resPool.plan.kind, 'pool');
});

test('Planted B5: Sentence 1 helps on a real unprotected liquidation crash, and hurts on a 1.5% wick-and-bounce with tight proposeStop', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;

  // 20 prior daily bars with a -15% worst day on day 5
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', {
    5: { o: '100', h: '100', l: '85', c: '90' },
  });

  // Scenario A: 10x long BTC ($10k notional on $1k equity) crashes -12% to liquidation -> Sentence 1 stops out cleanly and HELPS!
  const hourlyCrash = [
    [tradeDay, '100', '100', '98', '99'],
    [tradeDay + HOUR_MS, '99', '99', '92', '93'],
    [tradeDay + 2 * HOUR_MS, '93', '93', '88', '88'],
  ];
  const candlesCrash = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourlyCrash } });
  const acctCrash = reconstructAccount(
    {
      id: 'crash-1',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '91',
          size: '100',
          before: '100',
          made: '-900',
          taker: true,
          fee: '4.5',
          feeCoin: 'USDC',
          liquidates: true,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: tradeDay - HOUR_MS }],
      funding: [],
      recordPoints: [{ atMs: tradeDay - HOUR_MS, worth: '1000', made: '0' }],
    },
    { candlesByCoin: candlesCrash, marketMap },
  );
  const resCrash = evaluateNoStopWorstDay(acctCrash, buildDailyIndex(candlesCrash), {
    id: 'no_stop_prod_all',
    gate: 'all',
    stopMode: 'prod',
  });
  assert.equal(resCrash.spokenCount, 1);
  assert.equal(resCrash.helpedCautious, true);
  assert.ok(resCrash.cautiousDeltaBig > parseDec('500'), `expected big rescue savings, got ${resCrash.cautiousDelta}`);

  // Scenario B: 10x long BTC dips -1.2% (hitting `proposeStop`'s 0.5% stop!) then rallies +10% -> HURTS!
  const hourlyBounce = [
    [tradeDay, '100', '100', '98.8', '99.5'],
    [tradeDay + HOUR_MS, '99.5', '110', '99.5', '110'],
  ];
  const candlesBounce = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourlyBounce } });
  const acctBounce = reconstructAccount(
    {
      id: 'bounce-1',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '110',
          size: '100',
          before: '100',
          made: '1000',
          taker: true,
          fee: '5.5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: tradeDay - HOUR_MS }],
      funding: [],
      recordPoints: [{ atMs: tradeDay - HOUR_MS, worth: '1000', made: '0' }],
    },
    { candlesByCoin: candlesBounce, marketMap },
  );
  const resBounce = evaluateNoStopWorstDay(acctBounce, buildDailyIndex(candlesBounce), {
    id: 'no_stop_prod_all',
    gate: 'all',
    stopMode: 'prod',
  });
  assert.equal(resBounce.spokenCount, 1);
  assert.equal(resBounce.hurtCautious, true);
  assert.ok(resBounce.cautiousDeltaBig < parseDec('-800'), `expected large missed-win hurt, got ${resBounce.cautiousDelta}`);
});

test('Planted B6: BEST CUT smallest cut shrinks endangered trade against worst-day, survives crash, and preserves zero-trigger identity on safe accounts', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;

  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '80', c: '85' } }); // -20% worst day
  const hourlyCrash = [
    [tradeDay, '100', '100', '96', '96'],
    [tradeDay + HOUR_MS, '96', '96', '88', '88'],
    [tradeDay + 2 * HOUR_MS, '88', '95', '88', '94'],
  ];
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourlyCrash } });
  const idx = buildDailyIndex(candles);

  // Account 1: 10x long BTC ($10k on $1k equity) -> worst day (-20%) liquidates it! BEST CUT shrinks at open, survives -12% crash!
  const acctDanger = reconstructAccount(
    {
      id: 'bc-danger',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '91',
          size: '100',
          before: '100',
          made: '-900',
          taker: true,
          fee: '4.5',
          feeCoin: 'USDC',
          liquidates: true,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: tradeDay - HOUR_MS }],
      funding: [],
      recordPoints: [{ atMs: tradeDay - HOUR_MS, worth: '1000', made: '0' }],
    },
    { candlesByCoin: candles, marketMap },
  );
  const bcDanger = evaluateBestCutBasis(acctDanger, idx, { id: 'bestcut_worst_day_exact', basis: 'worst-day', cadence: 'exact' });
  assert.ok(bcDanger.spokenCount >= 1);
  assert.equal(bcDanger.helpedCautious, true);
  assert.ok(bcDanger.cautiousDeltaBig > parseDec('300'), `expected BEST CUT rescue savings, got ${bcDanger.cautiousDelta}`);

  // Account 2: 2x safe long BTC ($2k on $1k equity) -> survives -20% worst day easily! MUST NOT SPEAK and delta MUST BE EXACT 0n!
  const acctSafe = reconstructAccount(
    {
      id: 'bc-safe',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '20',
          before: '0',
          made: '0',
          taker: true,
          fee: '1',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '94',
          size: '20',
          before: '20',
          made: '-120',
          taker: true,
          fee: '1',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 3 * HOUR_MS,
        },
      ],
      moves: [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: tradeDay - HOUR_MS }],
      funding: [],
      recordPoints: [{ atMs: tradeDay - HOUR_MS, worth: '1000', made: '0' }],
    },
    { candlesByCoin: candles, marketMap },
  );
  const allSafe = evaluateBetaTwoOnAccount(acctSafe, idx);
  for (const [vid, row] of Object.entries(allSafe)) {
    if (row.spokenCount === 0) {
      assert.equal(row.cautiousDeltaBig, ZERO, `zero-trigger cautious drift on ${vid}`);
      assert.equal(row.generousDeltaBig, ZERO, `zero-trigger generous drift on ${vid}`);
    }
  }
  assert.equal(allSafe.bestcut_worst_day_exact.spokenCount, 0);
  assert.equal(allSafe.no_stop_prod_wd_liq.spokenCount, 0);
});

test('Planted B7: zero-per-person-row shard rollup merges across shards with 0 drift and valid Markdown output', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '80', c: '85' } });
  const hourly = [
    [tradeDay, '100', '100', '92', '93'],
    [tradeDay + HOUR_MS, '93', '93', '88', '88'],
  ];
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourly } });
  const idx = buildDailyIndex(candles);

  const acct = reconstructAccount(
    {
      id: 'rollup-1',
      fills: [
        {
          orderId: 'o0a',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '5',
          before: '0',
          made: '0',
          taker: true,
          fee: '0.25',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay - 40 * DAY_MS,
        },
        {
          orderId: 'o0b',
          coin: 'BTC',
          side: 'sell',
          price: '100',
          size: '5',
          before: '5',
          made: '0',
          taker: true,
          fee: '0.25',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay - 39 * DAY_MS,
        },
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '91',
          size: '100',
          before: '100',
          made: '-900',
          taker: true,
          fee: '4.5',
          feeCoin: 'USDC',
          liquidates: true,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: tradeDay - 41 * DAY_MS }],
      funding: [],
      recordPoints: [{ atMs: tradeDay - 41 * DAY_MS, worth: '1000', made: '0' }],
    },
    { candlesByCoin: candles, marketMap },
  );
  const bt = evaluateBetaTwoOnAccount(acct, idx);
  const s1 = createBetaTwoRollup({ shardIndex: 1, shardTotal: 2 });
  const s2 = createBetaTwoRollup({ shardIndex: 2, shardTotal: 2 });
  foldBetaTwoIntoRollup(s1, {
    sizeBucket: 'small',
    fate: 'liquidated_active',
    discoverySource: 'live_trades',
    fillsTruncated: false,
    totalOrders: acct.totalOrders,
    liveSnapshot: { openPositions: 1, withoutStop: 1 },
    baselineLiquidations: 1,
    betaTwo: bt,
  });
  foldBetaTwoIntoRollup(s2, {
    sizeBucket: 'small',
    fate: 'liquidated_active',
    discoverySource: 'transfer_hop',
    fillsTruncated: false,
    totalOrders: acct.totalOrders,
    liveSnapshot: null,
    baselineLiquidations: 1,
    betaTwo: bt,
  });
  const fin1 = finalizeBetaTwoRollup(s1, { elapsedSec: 1 });
  const fin2 = finalizeBetaTwoRollup(s2, { elapsedSec: 1 });
  const report = buildReportFromBetaTwoRollups([fin1, fin2]);
  assert.equal(report.cohort.totalAccounts, 2);
  assert.equal(report.zeroTriggerDriftCount, 0);
  assert.equal(report.cohort.accounts30dPlus, 2);
  assert.equal(report.all.variants.bestcut_worst_day_exact.helpedCautious, 2);
  const md = renderBetaTwoMarkdown(report);
  assert.ok(md.includes('Beta-Switch Two-Sentence Replay Report'));
  assert.ok(md.includes('bestcut_worst_day_exact'));
  assert.ok(md.includes('no_stop_prod_all'));
});
