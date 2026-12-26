import { describe, expect, it } from 'vitest';
import { lintCopy } from '../../../../../../../../tooling/line-words/specs.mjs';
import {
  formatDec,
  parseDec,
  SCALE,
  type ImpactAccount,
  type ImpactMarket,
  type ImpactPosition,
  type MarginTier,
} from '../../../risk/draft-impact.ts';
import {
  evaluateBestCutHeadless,
  ordinaryFall,
  worstDayTogether,
  worstWeekTogether,
  type DailyPriceBar,
  type FallBasis,
  type MarketHistory,
} from '../index.ts';
import { loadAllRecordedOpenAccounts } from './fuzz-generator.testkit.ts';

const DAY_MS = 86_400_000;

interface HlCandle {
  t: number;
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
}

const TOP_COINS = [
  'BTC',
  'ETH',
  'SOL',
  'HYPE',
  'XRP',
  'DOGE',
  'SUI',
  'ARB',
  'AVAX',
  'LINK',
  'AAVE',
  'BNB',
  'LTC',
  'NEAR',
  'OP',
  'APT',
  'kPEPE',
  'WIF',
  'ADA',
  'TON',
] as const;

const MAJORS = ['BTC', 'ETH', 'SOL', 'HYPE', 'BNB', 'XRP'] as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchHlDailyBars(coin: string, nowMs: number): Promise<readonly DailyPriceBar[]> {
  const startTime = nowMs - 375 * DAY_MS;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'candleSnapshot',
        req: { coin, interval: '1d', startTime, endTime: nowMs },
      }),
    });
    if (res.status === 429) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (!res.ok) return [];
    const rows = (await res.json()) as HlCandle[];
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => ({
      t: r.t,
      open: r.o,
      high: r.h,
      low: r.l,
      close: r.c,
    }));
  }
  return [];
}

const flatTier = (rate: string, maxLev: number): readonly MarginTier[] => [
  { lowerBound: '0', maxLeverage: maxLev, maintenanceRate: rate, maintenanceDeduction: '0' },
];

function mkMarket(symbol: string, mark: string, maxLev = 20): ImpactMarket {
  const mmRate = maxLev >= 40 ? '0.0125' : maxLev >= 25 ? '0.02' : maxLev >= 20 ? '0.025' : '0.05';
  const lotSize = Number(mark) >= 10000 ? '0.0001' : Number(mark) >= 500 ? '0.001' : Number(mark) >= 10 ? '0.01' : '1';
  return {
    symbol,
    kind: 'perp',
    dex: '',
    collateralAsset: 'USDC',
    mark,
    tickSize: '0.0001',
    lotSize,
    minOrderNotional: '10',
    maxLeverage: maxLev,
    tiers: flatTier(mmRate, maxLev),
    takerFeeRate: '0.00045',
    makerFeeRate: '0.00015',
    hourlyFundingRate: '0.0000125',
    crossWithdrawalFloorRate: '0.1',
    book: null,
  };
}

function makeAccount(
  legs: readonly { coin: string; side: 'long' | 'short'; notionalUsd: number; maxLev?: number; stopPct?: number }[],
  leverage: number,
  markByCoin: ReadonlyMap<string, string>,
): ImpactAccount {
  let totalNotional = 0;
  const positions: ImpactPosition[] = [];
  const markets: ImpactMarket[] = [];
  const orders: ImpactAccount['orders'][number][] = [];

  for (const leg of legs) {
    const symbol = `${leg.coin}-PERP`;
    const mark = markByCoin.get(leg.coin)!;
    const mkBig = parseDec(mark)!;
    const mkt = mkMarket(symbol, mark, leg.maxLev ?? 20);
    markets.push(mkt);
    const lot = parseDec(mkt.lotSize)!;
    const rawSz = (BigInt(Math.round(leg.notionalUsd)) * SCALE * SCALE) / mkBig;
    const sz = (rawSz / lot) * lot;
    const finalSz = sz > 0n ? sz : lot;
    totalNotional += leg.notionalUsd;
    positions.push({
      symbol,
      side: leg.side,
      size: formatDec(finalSz),
      entryPrice: mark,
      markPrice: mark,
      marginMode: 'cross',
      leverage: Math.max(1, Math.round(leverage)),
      margin: String(Math.round(leg.notionalUsd / leverage)),
      unrealisedPnl: '0',
      isolatedEquity: null,
      liquidationPrice: { known: false },
    });
    if (leg.stopPct !== undefined) {
      const trigBig =
        leg.side === 'long'
          ? (mkBig * BigInt(Math.round((1 - leg.stopPct) * 10_000))) / 10_000n
          : (mkBig * BigInt(Math.round((1 + leg.stopPct) * 10_000))) / 10_000n;
      orders.push({
        id: `stop-${symbol}`,
        symbol,
        side: leg.side === 'long' ? 'sell' : 'buy',
        kind: 'stop',
        remaining: formatDec(finalSz),
        price: formatDec(trigBig),
        triggerPrice: formatDec(trigBig),
        reduceOnly: true,
        reliability: 'exchange_market',
        lockedMargin: '0',
      });
    }
  }

  const equity = (totalNotional / leverage).toFixed(2);
  return {
    mode: 'standard',
    poolCrossEquity: { 'shared:USDC': equity },
    tradingWithdrawable: null,
    safeOutsideCash: null,
    cashReserve: '0',
    positions,
    orders,
    markets,
    bills: [],
  };
}

function pctFmt(decStr: string | null | undefined): string {
  if (!decStr) return 'n/a';
  return `${(Number(decStr) * 100).toFixed(1)}%`;
}

describe('BEST CUT v2 — real Hyperliquid past-year 1d OHLC rarity & 3-way comparison (GitHub runner ONLY)', () => {
  it('measures exact per-coin worst-day/worst-week/ordinary-week moves and careful-account speak rates', async () => {
    if (!process.env.GITHUB_ACTIONS) {
      throw new Error('Refusing to fetch Hyperliquid public candles outside GitHub Actions.');
    }

    const nowMs = Date.now();
    const recorded = loadAllRecordedOpenAccounts().filter((r) => r.name.startsWith('hl-recorded-'));
    const allCoins = new Set<string>(TOP_COINS);
    for (const r of recorded) {
      for (const p of r.account.positions) {
        allCoins.add(p.symbol.replace(/-PERP$/, ''));
      }
    }

    const dailyBars: Record<string, readonly DailyPriceBar[]> = {};
    const markByCoin = new Map<string, string>();
    const historyClose: Record<string, MarketHistory> = {};

    console.log(`\nFetching real 372-day 1d OHLC candles from Hyperliquid public API for ${allCoins.size} coins...`);
    for (const coin of allCoins) {
      const bars = await fetchHlDailyBars(coin, nowMs);
      await sleep(140);
      if (bars.length > 0) {
        const sym = `${coin}-PERP`;
        dailyBars[sym] = bars;
        markByCoin.set(coin, bars[bars.length - 1]!.close);
        historyClose[sym] = {
          firstDayMs: bars[0]!.t,
          close: bars.map((b) => b.close),
        };
      }
    }

    // 1. Per-coin table: worst-day (down/up), worst-week (down/up), ordinary-week (down/up)
    console.log('\n=== 1. REAL PAST-YEAR PER-COIN MOVES (365-DAY 1D OHLC) ===');
    console.log('COIN   | BARS | WD_DOWN (date)     | WD_UP (date)       | WW_DOWN | WW_UP  | OW_DOWN | OW_UP');
    for (const coin of TOP_COINS) {
      const sym = `${coin}-PERP`;
      const bars = dailyBars[sym];
      const mark = markByCoin.get(coin);
      if (!bars || !mark) {
        console.log(`${coin.padEnd(6)} | MISSING`);
        continue;
      }
      const legL = [{ symbol: sym, side: 'long' as const, size: '1', mark }];
      const legS = [{ symbol: sym, side: 'short' as const, size: '1', mark }];
      const wdL = worstDayTogether(legL, dailyBars, { now: nowMs });
      const wdS = worstDayTogether(legS, dailyBars, { now: nowMs });
      const wwL = worstWeekTogether(legL, dailyBars, { now: nowMs });
      const wwS = worstWeekTogether(legS, dailyBars, { now: nowMs });
      const owL = ordinaryFall(legL, historyClose);
      const owS = ordinaryFall(legS, historyClose);
      const dt = (r: typeof wdL) => (r.status === 'fall' ? new Date(r.windowStartMs).toISOString().slice(0, 10) : 'n/a');
      const mv = (r: typeof wdL) => (r.status === 'fall' ? pctFmt(r.headlineMove) : r.status);
      console.log(
        `${coin.padEnd(6)} | ${String(bars.length).padStart(4)} | ${mv(wdL).padStart(6)} (${dt(wdL)}) | ${mv(wdS).padStart(6)} (${dt(wdS)}) | ${mv(wwL).padStart(7)} | ${mv(wwS).padStart(6)} | ${mv(owL).padStart(7)} | ${mv(owS).padStart(6)}`,
      );
    }

    // 2. OPERATOR's pictured $5k / $10k SOL / $40k ETH account with REAL past-year SOL & ETH candles
    console.log('\n=== 2. OPERATOR PICTURED ACCOUNT ($5k / $10k SOL 5%MM / $40k ETH 2%MM) ON REAL HL CANDLES ===');
    const opAccount: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [
        {
          symbol: 'SOL-PERP',
          side: 'long',
          size: '100',
          entryPrice: '100',
          markPrice: '100',
          marginMode: 'cross',
          leverage: 10,
          margin: '1000',
          unrealisedPnl: '0',
          isolatedEquity: null,
          liquidationPrice: { known: false },
        },
        {
          symbol: 'ETH-PERP',
          side: 'long',
          size: '20',
          entryPrice: '2000',
          markPrice: '2000',
          marginMode: 'cross',
          leverage: 25,
          margin: '1600',
          unrealisedPnl: '0',
          isolatedEquity: null,
          liquidationPrice: { known: false },
        },
      ],
      orders: [],
      markets: [
        { ...mkMarket('SOL-PERP', '100', 10), tiers: flatTier('0.05', 10), lotSize: '0.01' },
        { ...mkMarket('ETH-PERP', '2000', 25), tiers: flatTier('0.02', 25), lotSize: '0.001' },
      ],
      bills: [],
    };
    for (const basis of ['ordinary-week', 'worst-day', 'worst-week'] as const) {
      const res = evaluateBestCutHeadless({ account: opAccount, dailyBars, basis, now: nowMs });
      const move = res.fall?.status === 'fall' ? pctFmt(res.fall.headlineMove) : (res.fall?.status ?? 'none');
      const cutDesc =
        res.cut.status === 'cut'
          ? res.cut.best.kind === 'single'
            ? `${res.cut.best.symbol} share=${res.cut.best.share} ($${res.cut.best.cutNotional}, cost $${res.cut.best.exitCost})`
            : `POOL share=${res.cut.best.share} ($${res.cut.best.totalCutNotional}, cost $${res.cut.best.totalExitCost})`
          : res.cut.status;
      console.log(`  [${basis.padEnd(13)}] move=${move} | cut=${cutDesc}`);
      console.log(`      line="${res.line?.words ?? 'SILENT'}" btn="${res.line?.button ?? ''}"`);
      console.log(`      review="${res.reviewWords ?? 'n/a'}"`);
    }

    // 3. All 6 recorded real Hyperliquid open accounts (liquidation-positions.json)
    console.log('\n=== 3. ALL 6 RECORDED HYPERLIQUID OPEN ACCOUNTS (3-WAY COMPARISON) ===');
    for (const rec of recorded) {
      console.log(
        `\n  Account: ${rec.name} (${rec.account.positions.map((p) => `${p.side} ${p.symbol.replace('-PERP', '')} ${p.marginMode}`).join(', ')})`,
      );
      for (const basis of ['ordinary-week', 'worst-day', 'worst-week'] as const) {
        const res = evaluateBestCutHeadless({ account: rec.account, dailyBars, basis, now: nowMs });
        const move = res.fall?.status === 'fall' ? pctFmt(res.fall.headlineMove) : (res.fall?.status ?? 'none');
        console.log(
          `    [${basis.padEnd(13)}] status=${res.cut.status.padEnd(14)} move=${move.padStart(6)} | line="${res.line?.words ?? 'SILENT'}" | review="${res.reviewWords ?? '-'}"`,
        );
      }
    }

    // 4. Careful-account speak-rate audit across leverage tiers & cohorts!
    console.log('\n=== 4. CAREFUL-ACCOUNT SPEAK-RATE AUDIT (REAL PAST-YEAR 1D OHLC) ===');
    const lintViolations: string[] = [];

    const checkCohort = (
      label: string,
      accounts: readonly { name: string; account: ImpactAccount }[],
      bases: readonly FallBasis[] = ['ordinary-week', 'worst-day', 'worst-week'],
    ) => {
      const row: string[] = [];
      for (const basis of bases) {
        let speaks = 0;
        let fullCloses = 0;
        let unknown = 0;
        for (const item of accounts) {
          const res = evaluateBestCutHeadless({ account: item.account, dailyBars, basis, now: nowMs });
          if (res.cut.status === 'unknown') unknown += 1;
          else if (res.cut.status !== 'safe') {
            speaks += 1;
            if (res.cut.status === 'cut' && res.cut.best.share === '1') fullCloses += 1;
            if (res.line && res.line.button) {
              const lint = lintCopy(res.line.words, res.line.button);
              if (!lint.ok)
                lintViolations.push(
                  `${label}/${item.name}/${basis}: "${res.line.words}" [${res.line.button}] => ${lint.violations.join('; ')}`,
                );
            }
          }
        }
        const evaluated = accounts.length - unknown;
        const pctStr = evaluated > 0 ? `${((speaks / evaluated) * 100).toFixed(1)}%` : 'n/a';
        row.push(`${basis}=${speaks}/${evaluated} (${pctStr}, full=${fullCloses})`);
      }
      console.log(`  ${label.padEnd(42)} | ${row.join(' | ')}`);
    };

    const availableMajors = MAJORS.filter((c) => markByCoin.has(c));
    const availableTop20 = TOP_COINS.filter((c) => markByCoin.has(c));

    // Cohort A: Single-coin majors (long & short, unstopped) by leverage
    console.log('\n  -- Cohort A: Single-coin MAJORS (BTC, ETH, SOL, HYPE, BNB, XRP), Long + Short, UNSTOPPED --');
    for (const lev of [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 7, 10]) {
      const list: { name: string; account: ImpactAccount }[] = [];
      for (const coin of availableMajors) {
        for (const side of ['long', 'short'] as const) {
          list.push({ name: `${coin}-${side}-${lev}x`, account: makeAccount([{ coin, side, notionalUsd: 10_000 }], lev, markByCoin) });
        }
      }
      checkCohort(`Majors ${lev}x (unstopped, n=${list.length})`, list);
    }

    // Cohort A-long-only
    console.log('\n  -- Cohort A-Long: Single-coin MAJORS Long-only, UNSTOPPED --');
    for (const lev of [1, 2, 3, 4, 5, 7, 10]) {
      const list = availableMajors.map((coin) => ({
        name: `${coin}-long-${lev}x`,
        account: makeAccount([{ coin, side: 'long', notionalUsd: 10_000 }], lev, markByCoin),
      }));
      checkCohort(`Majors Long ${lev}x (n=${list.length})`, list);
    }

    // Cohort B: Single-coin Top-20 (majors + alts, long & short, unstopped)
    console.log('\n  -- Cohort B: Single-coin TOP-20 (majors + alts), Long + Short, UNSTOPPED --');
    for (const lev of [1, 2, 3, 4, 5, 7, 10]) {
      const list: { name: string; account: ImpactAccount }[] = [];
      for (const coin of availableTop20) {
        for (const side of ['long', 'short'] as const) {
          list.push({ name: `${coin}-${side}-${lev}x`, account: makeAccount([{ coin, side, notionalUsd: 10_000 }], lev, markByCoin) });
        }
      }
      checkCohort(`Top-20 ${lev}x (unstopped, n=${list.length})`, list);
    }

    // Cohort C: Multi-coin cross portfolios (unstopped)
    console.log('\n  -- Cohort C: Multi-coin CROSS portfolios (same-side + hedged), UNSTOPPED --');
    const multiDefs: { name: string; legs: { coin: string; side: 'long' | 'short'; notionalUsd: number }[] }[] = [
      {
        name: 'BTC+ETH long',
        legs: [
          { coin: 'BTC', side: 'long', notionalUsd: 25_000 },
          { coin: 'ETH', side: 'long', notionalUsd: 25_000 },
        ],
      },
      {
        name: 'ETH+SOL long',
        legs: [
          { coin: 'ETH', side: 'long', notionalUsd: 40_000 },
          { coin: 'SOL', side: 'long', notionalUsd: 10_000 },
        ],
      },
      {
        name: 'BTC+SOL long',
        legs: [
          { coin: 'BTC', side: 'long', notionalUsd: 30_000 },
          { coin: 'SOL', side: 'long', notionalUsd: 20_000 },
        ],
      },
      {
        name: 'BTC+ETH+SOL long',
        legs: [
          { coin: 'BTC', side: 'long', notionalUsd: 20_000 },
          { coin: 'ETH', side: 'long', notionalUsd: 20_000 },
          { coin: 'SOL', side: 'long', notionalUsd: 10_000 },
        ],
      },
      {
        name: 'ETH+HYPE long',
        legs: [
          { coin: 'ETH', side: 'long', notionalUsd: 30_000 },
          { coin: 'HYPE', side: 'long', notionalUsd: 20_000 },
        ],
      },
      {
        name: 'SOL+DOGE long',
        legs: [
          { coin: 'SOL', side: 'long', notionalUsd: 25_000 },
          { coin: 'DOGE', side: 'long', notionalUsd: 25_000 },
        ],
      },
      {
        name: 'BTC long + ETH short (hedged)',
        legs: [
          { coin: 'BTC', side: 'long', notionalUsd: 25_000 },
          { coin: 'ETH', side: 'short', notionalUsd: 25_000 },
        ],
      },
      {
        name: 'ETH long + SOL short (hedged)',
        legs: [
          { coin: 'ETH', side: 'long', notionalUsd: 25_000 },
          { coin: 'SOL', side: 'short', notionalUsd: 25_000 },
        ],
      },
      {
        name: 'BTC+ETH short',
        legs: [
          { coin: 'BTC', side: 'short', notionalUsd: 25_000 },
          { coin: 'ETH', side: 'short', notionalUsd: 25_000 },
        ],
      },
      {
        name: 'ETH+SOL short',
        legs: [
          { coin: 'ETH', side: 'short', notionalUsd: 30_000 },
          { coin: 'SOL', side: 'short', notionalUsd: 20_000 },
        ],
      },
    ].filter((d) => d.legs.every((l) => markByCoin.has(l.coin)));

    for (const lev of [1, 2, 3, 4, 5, 7, 10]) {
      const list = multiDefs.map((d) => ({ name: `${d.name}-${lev}x`, account: makeAccount(d.legs, lev, markByCoin) }));
      checkCohort(`Multi-coin ${lev}x (unstopped, n=${list.length})`, list);
    }

    // Cohort D: Careful accounts WITH stops (5% or 10% exchange market stop)
    console.log('\n  -- Cohort D: Careful accounts WITH a 10% exchange stop (Majors + Multi-coin, 2x..5x) --');
    const stoppedList: { name: string; account: ImpactAccount }[] = [];
    for (const lev of [2, 3, 4, 5]) {
      for (const coin of availableMajors) {
        stoppedList.push({
          name: `${coin}-long-${lev}x-stop10`,
          account: makeAccount([{ coin, side: 'long', notionalUsd: 10_000, stopPct: 0.1 }], lev, markByCoin),
        });
      }
    }
    checkCohort(`Majors 2x-5x WITH 10% stop (n=${stoppedList.length})`, stoppedList);

    // Aggregate careful-account summary (1x..3x, 1x..4x, 1x..5x)
    console.log('\n=== 5. AGGREGATE CAREFUL-ACCOUNT SUMMARY (ALL UNSTOPPED COHORTS COMBINED) ===');
    for (const [label, levs] of [
      ['Careful <= 2x (1x, 2x)', [1, 2]],
      ['Careful <= 3x (1x, 2x, 3x)', [1, 2, 3]],
      ['Careful <= 4x (1x, 2x, 3x, 4x)', [1, 2, 3, 4]],
      ['Careful <= 5x (1x, 2x, 3x, 4x, 5x)', [1, 2, 3, 4, 5]],
    ] as const) {
      const majorsAll: { name: string; account: ImpactAccount }[] = [];
      const top20All: { name: string; account: ImpactAccount }[] = [];
      const multiAll: { name: string; account: ImpactAccount }[] = [];
      for (const lev of levs) {
        for (const coin of availableMajors) {
          for (const side of ['long', 'short'] as const) {
            majorsAll.push({
              name: `${coin}-${side}-${lev}x`,
              account: makeAccount([{ coin, side, notionalUsd: 10_000 }], lev, markByCoin),
            });
          }
        }
        for (const coin of availableTop20) {
          for (const side of ['long', 'short'] as const) {
            top20All.push({
              name: `${coin}-${side}-${lev}x`,
              account: makeAccount([{ coin, side, notionalUsd: 10_000 }], lev, markByCoin),
            });
          }
        }
        for (const d of multiDefs) {
          multiAll.push({ name: `${d.name}-${lev}x`, account: makeAccount(d.legs, lev, markByCoin) });
        }
      }
      checkCohort(`${label} — Majors`, majorsAll);
      checkCohort(`${label} — Top-20`, top20All);
      checkCohort(`${label} — Multi-coin`, multiAll);
    }

    console.log(`\n=== 6. COPY LINTER CHECK (tooling/line-words/specs.mjs) ===`);
    console.log(`LINT_VIOLATIONS=${lintViolations.length}`);
    for (const v of lintViolations.slice(0, 15)) console.log(`  VIOLATION: ${v}`);
    expect(lintViolations).toEqual([]);
  }, 300_000);
});
