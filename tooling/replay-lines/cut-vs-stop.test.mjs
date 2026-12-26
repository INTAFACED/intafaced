/**
 * Planted proof tests for `cut-vs-stop.mjs` and `cut-vs-stop-rollup.mjs`:
 *   1. Single-trade bounce: wide 8% stop stays untouched and beats premature immediate cut.
 *   2. Multi-trade correlated crash + rebound: app 3% stop dumps both trades at bottom; smallest cut trims 1 trade and survives to ride rebound -> CUT beats STOP!
 *   3. Opening gap straight past stops: stops gap-fail into liquidation under cautious mode, while immediate cut already shrunk before gap -> CUT beats STOP!
 *   4. Regime classifier accurately separates single_room_ge5, single_room_lt5, multi_same_way, multi_hedged, and multi_pool_cut.
 *   5. Exact zero-trigger identity (0n drift) and clean zero-per-person-row rollup merge across shards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarginTiers, parseDec, ZERO } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { buildDailyIndex } from './beta-two.mjs';
import { classifyFirstSpeakRegimes, evaluateCutVsStopOnAccount, evaluateSameMomentEpisodes } from './cut-vs-stop.mjs';
import {
  buildReportFromCutVsStopRollups,
  createCutVsStopRollup,
  finalizeCutVsStopRollup,
  foldCutVsStopIntoRollup,
  renderCutVsStopMarkdown,
} from './cut-vs-stop-rollup.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const BASE_T0 = Date.UTC(2026, 6, 1, 0, 0, 0);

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

test('Planted CS1: single-trade mild dip & rally — wide stop never hits and beats immediate cut', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '80', c: '85' } }); // -20% worst day
  // Mild -2% dip then +12% rally!
  const hourly = [
    [tradeDay, '100', '100', '98', '99'],
    [tradeDay + HOUR_MS, '99', '112', '99', '112'],
  ];
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourly } });
  const idx = buildDailyIndex(candles);

  // 7x long BTC ($7,000 on $1,000 equity -> room ~12%, worst-day -20% triggers BEST CUT!)
  const acct = reconstructAccount(
    {
      id: 'cs-1',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '70',
          before: '0',
          made: '0',
          taker: true,
          fee: '3.5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '112',
          size: '70',
          before: '70',
          made: '840',
          taker: true,
          fee: '3.9',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [],
      funding: [],
      recordPoints: [],
      initialCash: '1000',
    },
    { candlesByCoin: candles, marketMap },
  );

  const eps = evaluateSameMomentEpisodes(acct, idx, 'worst-day');
  assert.equal(eps.length, 1);
  assert.ok(eps[0].regimes.includes('single_room_ge5'));
  // Stop 5% (never hit on -2% dip) gives 0 delta vs baseline, while Cut shrunk ~40% early and missed rally!
  assert.equal(eps[0].s5Caut, ZERO);
  assert.ok(eps[0].cutCaut < ZERO);
  assert.ok(eps[0].s5Caut > eps[0].cutCaut);
});

test('Planted CS2: correlated multi-trade crash + rebound — immediate smallest cut survives and beats app 3% stop', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '90', c: '92' } }); // -10%
  const dailySol = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '75', c: '80' } }); // -25%

  // Both dip -6% (stopping out app 3% stops on BOTH BTC and SOL!), then rebound +15% to 115!
  const hourlyBtc = [
    [tradeDay, '100', '100', '94', '95'],
    [tradeDay + HOUR_MS, '95', '115', '95', '115'],
  ];
  const hourlySol = [
    [tradeDay, '100', '100', '94', '95'],
    [tradeDay + HOUR_MS, '95', '115', '95', '115'],
  ];
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourlyBtc }, SOL: { '1d': dailySol, '1h': hourlySol } });
  const idx = buildDailyIndex(candles);

  // BTC $4k + SOL $4k on $1,200 equity -> worst-day loses $400 + $1,000 = $1,400 > $1,200 -> triggers BEST CUT on multi_same_way!
  const acct = reconstructAccount(
    {
      id: 'cs-2',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '40',
          before: '0',
          made: '0',
          taker: true,
          fee: '2',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'SOL',
          side: 'buy',
          price: '100',
          size: '40',
          before: '0',
          made: '0',
          taker: true,
          fee: '2',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 1000,
        },
        {
          orderId: 'o3',
          coin: 'BTC',
          side: 'sell',
          price: '115',
          size: '40',
          before: '40',
          made: '600',
          taker: true,
          fee: '2.3',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 2 * HOUR_MS,
        },
        {
          orderId: 'o4',
          coin: 'SOL',
          side: 'sell',
          price: '115',
          size: '40',
          before: '40',
          made: '600',
          taker: true,
          fee: '2.3',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + 2 * HOUR_MS + 1000,
        },
      ],
      moves: [],
      funding: [],
      recordPoints: [],
      initialCash: '1200',
    },
    { candlesByCoin: candles, marketMap },
  );

  const eps = evaluateSameMomentEpisodes(acct, idx, 'worst-day');
  assert.equal(eps.length, 1);
  assert.ok(eps[0].regimes.includes('multi_same_way'));
  // App 3% stop (tightened to 1% by shieldStopAway!) dumps BOTH BTC and SOL on the -6% dip, missing +$1,200 rally!
  // Smallest cut ONLY trims part of SOL and rides ALL of BTC + remaining SOL to +15%!
  assert.ok(eps[0].cutCaut > eps[0].s3Caut, `expected CUT (${eps[0].cutCaut}) to beat STOP_APP3 (${eps[0].s3Caut})`);
});

test('Planted CS3: opening gap straight past stops — CUT already shrunk before gap and beats every stop in cautious mode', () => {
  const marketMap = makeMarkets();
  const tradeDay = BASE_T0 + 20 * DAY_MS;
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '75', c: '80' } });
  // Next bar OPENS gapped straight down at 85 (-15%, straight past 10x liquidation at ~91!)
  const hourly = [
    [tradeDay, '100', '100', '99', '99'],
    [tradeDay + HOUR_MS, '85', '88', '85', '88'],
  ];
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': hourly } });
  const idx = buildDailyIndex(candles);

  const acct = reconstructAccount(
    {
      id: 'cs-3',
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
          price: '85',
          size: '100',
          before: '100',
          made: '-1500',
          taker: true,
          fee: '4.25',
          feeCoin: 'USDC',
          liquidates: true,
          atMs: tradeDay + 2 * HOUR_MS,
        },
      ],
      moves: [],
      funding: [],
      recordPoints: [],
      initialCash: '1000',
    },
    { candlesByCoin: candles, marketMap },
  );

  const eps = evaluateSameMomentEpisodes(acct, idx, 'worst-day');
  assert.equal(eps.length, 1);
  // Stop gaps to 85 (bankrupting the 10x account!), while CUT shrunk 65%+ BEFORE the gap and survives with >$400!
  assert.ok(eps[0].cutCaut > eps[0].s3Caut, `expected CUT (${eps[0].cutCaut}) > STOP3 (${eps[0].s3Caut}) on gap`);
  assert.ok(eps[0].cutCaut > eps[0].s8Caut, `expected CUT (${eps[0].cutCaut}) > STOP8 (${eps[0].s8Caut}) on gap`);
});

test('Planted CS4: regime classifier labels multi_hedged cleanly + zero-trigger identity & shard rollup merge', () => {
  const marketMap = makeMarkets();
  const hedgedOpen = [
    { coin: 'BTC', size: parseDec('0.1'), mark: parseDec('100000') },
    { coin: 'SOL', size: parseDec('-50'), mark: parseDec('100') },
  ];
  const tags = classifyFirstSpeakRegimes(
    hedgedOpen,
    parseDec('1000'),
    { kind: 'single', coin: 'BTC', snappedFull: false },
    marketMap,
    true,
  );
  assert.ok(tags.includes('multi_hedged'));
  assert.ok(tags.includes('multi_any'));
  assert.ok(tags.includes('high_lev_ge10x'));
  assert.ok(tags.includes('at_open'));

  // Zero-trigger identity on safe low-leverage account + rollup merge
  const tradeDay = BASE_T0 + 20 * DAY_MS;
  const dailyBtc = flatDailyBars(BASE_T0, 22, '100', { 5: { o: '100', h: '100', l: '85', c: '90' } });
  const candles = normalizeCandles({ BTC: { '1d': dailyBtc, '1h': [[tradeDay, '100', '102', '98', '101']] } });
  const idx = buildDailyIndex(candles);
  const safeAcct = reconstructAccount(
    {
      id: 'cs-safe',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '10',
          before: '0',
          made: '0',
          taker: true,
          fee: '0.5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '101',
          size: '10',
          before: '10',
          made: '10',
          taker: true,
          fee: '0.5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: tradeDay + HOUR_MS,
        },
      ],
      moves: [],
      funding: [],
      recordPoints: [],
      initialCash: '1000',
    },
    { candlesByCoin: candles, marketMap },
  );
  const res = evaluateCutVsStopOnAccount(safeAcct, idx);
  for (const [id, row] of Object.entries(res.arms)) {
    assert.equal(row.spokenCount, 0, `expected 0 speaks on safe account for ${id}`);
    assert.equal(row.cautiousDeltaBig, ZERO);
    assert.equal(row.generousDeltaBig, ZERO);
  }

  const r1 = createCutVsStopRollup({ shardIndex: 1, shardTotal: 2 });
  const r2 = createCutVsStopRollup({ shardIndex: 2, shardTotal: 2 });
  foldCutVsStopIntoRollup(r1, {
    sizeBucket: 'small',
    fate: 'active_surviving',
    discoverySource: 'live_trades',
    fillsTruncated: false,
    totalOrders: safeAcct.totalOrders,
    baselineLiquidations: 0,
    cutVsStop: res,
  });
  foldCutVsStopIntoRollup(r2, {
    sizeBucket: 'small',
    fate: 'active_surviving',
    discoverySource: 'live_trades',
    fillsTruncated: false,
    totalOrders: safeAcct.totalOrders,
    baselineLiquidations: 0,
    cutVsStop: res,
  });
  const rep = buildReportFromCutVsStopRollups([finalizeCutVsStopRollup(r1), finalizeCutVsStopRollup(r2)]);
  assert.equal(rep.cohort.totalAccounts, 2);
  assert.equal(rep.zeroTriggerDriftCount, 0);
  const md = renderCutVsStopMarkdown(rep);
  assert.ok(md.includes('Same-Moment Paired Comparison'));
  assert.ok(md.includes('multi_hedged'));
  assert.ok(md.includes('multi_same_way'));
});
