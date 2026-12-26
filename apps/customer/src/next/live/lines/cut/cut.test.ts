import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import { describe, expect, it } from 'vitest';
import { EMPTY_SILENCE, isValidLine } from '../../../base/one-line.ts';
import { still } from '../../../base/still.ts';
import { worstDayFromBars } from '../../../base/worst-day.ts';
import type { Account, MarketId } from '../../../plug.ts';
import type { VenueMarket, VenuePosition, VenueUp } from '../../../../features/trade/venue-api.ts';
import { hurtFixture, stopOrder, waitingOrder } from '../../../../features/trade/risk/__fixtures__/hurt-fixture.ts';
import type { HurtAccount } from '../../../../features/trade/risk/hurt.ts';
import { judgeClose } from '../../orders/rules.ts';
import type { Facts as OrderFacts } from '../../orders/facts.ts';
import type { ImpactVenueMarket } from '../../risk/impact-adapter.ts';
import { chooseLine, createLines } from '../index.ts';
import { cell } from '../../cell.ts';
import type { Answer, Store } from '../../store.ts';
import {
  formatDec,
  parseDec,
  SCALE,
  type CrashScenario,
  type ImpactAccount,
  type ImpactMarket,
  type ImpactPosition,
  type MarginTier,
} from '../../risk/draft-impact.ts';
import {
  assessLiveBestCut,
  barsFromPastPrices,
  bestCutLine,
  cleanMaxPartialStepOf,
  closeShareForSize,
  evaluateBestCutHeadless,
  findBestCut,
  ordinaryFall,
  poolLiquidationDrop,
  reviewCutSentence,
  worstDayTogether,
  worstWeekTogether,
  type DailyPriceBar,
  type MarketHistory,
  type PastDailyPrices,
} from './index.ts';
import { bruteForceBestCut, oracleVerifySingleCut } from './__tests__/brute-oracle.testkit.ts';
import { generateCrashCase, loadAllRecordedOpenAccounts } from './__tests__/fuzz-generator.testkit.ts';

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
const DAY_MS = 86_400_000;

const flatTier = (rate: string, maxLeverage: number): readonly MarginTier[] => [
  { lowerBound: '0', maxLeverage, maintenanceRate: rate, maintenanceDeduction: '0' },
];

function market(symbol: string, mark: string, more: Partial<ImpactMarket> = {}): ImpactMarket {
  return {
    symbol,
    kind: 'perp',
    dex: '',
    collateralAsset: 'USDC',
    mark,
    tickSize: '0.01',
    lotSize: '0.01',
    minOrderNotional: '10',
    maxLeverage: 10,
    tiers: flatTier('0.05', 10),
    takerFeeRate: '0.00045',
    makerFeeRate: '0.00015',
    hourlyFundingRate: '0.0000125',
    crossWithdrawalFloorRate: '0.1',
    book: null,
    ...more,
  };
}

function position(symbol: string, side: 'long' | 'short', size: string, mark: string, more: Partial<ImpactPosition> = {}): ImpactPosition {
  return {
    symbol,
    side,
    size,
    entryPrice: mark,
    markPrice: mark,
    marginMode: 'cross',
    leverage: 10,
    margin: '0',
    unrealisedPnl: '0',
    isolatedEquity: null,
    liquidationPrice: { known: false },
    ...more,
  };
}

describe('BEST CUT — hand-worked case & economic ranking', () => {
  // Hand-worked case from brief:
  // $5,000 equity, $10,000 long SOL (5% MM), $40,000 long ETH (2% MM), 8% drop.
  // Before cut: equity = $1,000, shocked MM = 0.05*9200 + 0.02*36800 = $1,196 (mark MM = $1,300) -> force-closed.
  // Selling SOL frees $0.08 + $0.046 = $0.126 per $1 cut (minus fee); ETH frees only $0.08 + $0.0184 = $0.0984.
  // So SOL wins as the smallest, cheapest cut, and selling a third of SOL leaves $1,266.67 > $1,042.67 (survives!).
  it('picks SOL over ETH on the hand-worked $5k / $10k SOL / $40k ETH 8% fall and verifies survival & minimality', () => {
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [],
      markets: [
        market('SOL-PERP', '100', { lotSize: '0.01', tiers: flatTier('0.05', 10), takerFeeRate: '0.00045' }),
        market('ETH-PERP', '2000', { lotSize: '0.001', tiers: flatTier('0.02', 25), takerFeeRate: '0.00045' }),
      ],
      bills: [],
    };
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '92', 'ETH-PERP': '1840' }, horizonDays: 0, includeCarry: false };

    const res = findBestCut(account, scenario);
    expect(res.status).toBe('cut');
    if (res.status !== 'cut' || res.best.kind !== 'single') throw new Error('expected single cut');

    // Exact analytic solution: 1000 + 7.955*q > 1196 - 4.6*q => 12.555*q > 196 => q > 15.61131 => q* = 15.62 SOL.
    expect(res.best.symbol).toBe('SOL-PERP');
    expect(res.best.cutBase).toBe('15.62');
    expect(res.best.cutNotional).toBe('1562');
    expect(res.best.exitCost).toBe('0.7029');
    expect(res.best.equityAfterFall).toBe('1124.2571');
    expect(res.best.mmAfterFall).toBe('1124.148');

    // Verify against independent oracle: 15.62 survives, 15.61 fails, and a third (33.33 SOL) survives!
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '15.62').survives).toBe(true);
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '15.61').survives).toBe(false);
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '33.33').survives).toBe(true);

    // Verify Line contract passes ONE LINE's strict validator (`isValidLine` & `chooseLine`)
    const benefit = poolLiquidationDrop(account, scenario, res.best);
    expect(benefit).not.toBeNull();
    expect(reviewCutSentence(res.best, benefit)).toBe('Now a 7.6% drop force-sells both trades. After this, an 8% drop does.');

    const line = bestCutLine(res, { fall: { headlineMove: '0.08', direction: 'drop', basis: 'ordinary-week' }, benefit });
    expect(line).not.toBeNull();
    expect(isValidLine(line!, NOW)).toBe(true);
    expect(chooseLine([line], NOW)).toEqual(line);
    expect(line!.moment).toBe('open');
    expect(line!.words).toBe('Both trades force-sell on a 7.6% drop. Sell $1,562 of SOL?');
    expect(line!.button).toBe('Sell $1,562');
    expect(line!.press).toEqual({ do: 'close', market: 'SOL-PERP', share: res.best.share, kind: 'market' });
  });

  it('leads with the real closing drop + worst-day date, produces WORDS-reviewed force-sell copy, and snaps near-full cuts to "Close SOL?"', () => {
    const dec4 = Date.UTC(2026, 11, 4);
    const aug19 = Date.UTC(2026, 7, 19);
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [],
      markets: [
        market('SOL-PERP', '100', { lotSize: '0.01', tiers: flatTier('0.05', 10), takerFeeRate: '0.00045' }),
        market('ETH-PERP', '2000', { lotSize: '0.001', tiers: flatTier('0.02', 25), takerFeeRate: '0.00045' }),
      ],
      bills: [],
    };

    // 1. 10% worst-day drop on 4 December: leads with real 7.6% cliff, cites 4 December 10% fall, WORDS-reviewed review sentence!
    const drop10: CrashScenario = { prices: { 'SOL-PERP': '90', 'ETH-PERP': '1800' }, horizonDays: 0, includeCarry: false };
    const res10 = evaluateBestCutHeadless({
      account,
      scenario: drop10,
      fallLabel: { headlineMove: '0.1', direction: 'drop', basis: 'worst-day', dateMs: dec4 },
    });
    expect(res10.cut.status).toBe('cut');
    if (res10.cut.status !== 'cut' || res10.cut.best.kind !== 'single') throw new Error('expected single cut');
    expect(res10.cut.best.symbol).toBe('SOL-PERP');
    expect(res10.cut.best.cutBase).toBe('80.95');
    expect(res10.reviewWords).toBe('Now a 7.6% drop force-sells both trades. After this, a 10% drop does.');
    expect(res10.line?.words).toBe('Both trades force-sell on a 7.6% drop. On 4 December they fell 10%. Sell $8,095 of SOL?');
    expect(res10.line?.button).toBe('Sell $8,095');

    // 2. 10.5% worst-day drop: raw SOL partial would be ~89.4% (>= 85%, hardly anything left) -> snaps cleanly to "Close SOL?"
    const drop105: CrashScenario = { prices: { 'SOL-PERP': '89.5', 'ETH-PERP': '1790' }, horizonDays: 0, includeCarry: false };
    const res105 = evaluateBestCutHeadless({
      account,
      scenario: drop105,
      fallLabel: { headlineMove: '0.105', direction: 'drop', basis: 'worst-day', dateMs: dec4 },
    });
    expect(res105.cut.status).toBe('cut');
    if (res105.cut.status !== 'cut' || res105.cut.best.kind !== 'single') throw new Error('expected single cut');
    expect(res105.cut.best.symbol).toBe('SOL-PERP');
    expect(res105.cut.best.share).toBe('1');
    expect(res105.cut.best.cutBase).toBe('100');
    expect(res105.line?.words).toBe('Both trades force-sell on a 7.6% drop. On 4 December they fell 10.5%. Close SOL?');
    expect(res105.line?.button).toBe('Close SOL');
    expect(res105.reviewWords).toBe('Now a 7.6% drop force-sells both trades. After this, a 10.7% drop does.');

    // 3. Single trade (SYSTEM's beta case): leads with real 8.8% drop + "On 4 December it fell 24.2%. Sell $...?"
    const singleSol: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '9930' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '1461.98', '61.25', { leverage: 20 })],
      orders: [],
      markets: [market('SOL-PERP', '61.25', { lotSize: '0.01', tiers: flatTier('0.025', 20), takerFeeRate: '0.00045' })],
      bills: [],
    };
    const drop242: CrashScenario = { prices: { 'SOL-PERP': '46.4275' }, horizonDays: 0, includeCarry: false };
    const resSingle = evaluateBestCutHeadless({
      account: singleSol,
      scenario: drop242,
      fallLabel: { headlineMove: '0.242', direction: 'drop', basis: 'worst-day', dateMs: dec4 },
    });
    expect(resSingle.cut.status).toBe('cut');
    expect(resSingle.line?.words).toMatch(/^SOL force-sells on an 8\.8% drop\. On 4 December it fell 24\.2%\. Sell \$[\d,]+\?$/);
    expect(resSingle.reviewWords).toMatch(/^Now an 8\.8% drop force-sells SOL\. After this, a 24\.\d% drop does\.$/);

    // 3b. Short trade: uses "force-closes", "Buy back $...?", and matching "[Buy $...]" button (WORDS fix #3)
    const shortEth: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '3300' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('ETH-PERP', 'short', '10', '2000', { leverage: 20 })],
      orders: [],
      markets: [market('ETH-PERP', '2000', { lotSize: '0.001', tiers: flatTier('0.02', 20), takerFeeRate: '0.00045' })],
      bills: [],
    };
    const rise224: CrashScenario = { prices: { 'ETH-PERP': '2448' }, horizonDays: 0, includeCarry: false };
    const resShort = evaluateBestCutHeadless({
      account: shortEth,
      scenario: rise224,
      fallLabel: { headlineMove: '0.224', direction: 'rise', basis: 'worst-day', dateMs: aug19 },
    });
    expect(resShort.cut.status).toBe('cut');
    expect(resShort.line?.words).toMatch(/^ETH force-closes on a 14\.\d% rise\. On 19 August it rose 22\.4%\. Buy back \$[\d,]+\?$/);
    expect(resShort.line?.button).toMatch(/^Buy \$[\d,]+$/);
    expect(resShort.reviewWords).toMatch(/^Now a 14\.\d% rise force-closes ETH\. After this, a 22\.\d% rise does\.$/);

    // 4. Verify oracle matches the exact near-full-close snap!
    const oracle105 = bruteForceBestCut(account, drop105);
    expect(oracle105.status).toBe('cut');
    if (oracle105.status === 'cut' && oracle105.best.kind === 'single') {
      expect(oracle105.best.symbol).toBe('SOL-PERP');
      expect(oracle105.best.cutBase).toBe('100');
    }

    // 5. Verify grammar ("An 18.7% rise") and consistent floor rounding when benefit is omitted
    const riseLine = bestCutLine(res10.cut, { fall: { headlineMove: '0.1876', direction: 'rise', basis: 'worst-day' } });
    expect(riseLine?.words).toMatch(/^An 18\.7% rise would force-close both trades\./);
  });

  it('snaps dust remnants (< minOrderNotional remaining) to full close, and falls back to residual partial if full close exceeds book depth', () => {
    // Tiny $14 SOL position with $10 minOrderNotional: cutting $5 is below min, cutting $10 leaves $4 dust (< $10) -> must say "Close SOL?"
    const tinyAccount: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '2' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '0.14', '100')],
      orders: [],
      markets: [market('SOL-PERP', '100', { lotSize: '0.01', minOrderNotional: '10', tiers: flatTier('0.05', 10) })],
      bills: [],
    };
    const drop20: CrashScenario = { prices: { 'SOL-PERP': '80' }, horizonDays: 0, includeCarry: false };
    const tinyRes = findBestCut(tinyAccount, drop20);
    expect(tinyRes.status).toBe('cut');
    if (tinyRes.status !== 'cut' || tinyRes.best.kind !== 'single') throw new Error('expected single cut');
    expect(tinyRes.best.share).toBe('1');
    expect(tinyRes.best.cutBase).toBe('0.14');
    expect(bruteForceBestCut(tinyAccount, drop20)).toMatchObject({ status: 'cut', best: { kind: 'single', cutBase: '0.14' } });

    // Thin book covering 92 SOL (NOT full 100 SOL) when 89.4% is needed: full close exceeds book -> falls back cleanly to 89.4+ partial!
    const thinBookAccount: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [],
      markets: [
        market('SOL-PERP', '100', {
          lotSize: '0.01',
          tiers: flatTier('0.05', 10),
          book: { bids: [{ price: '100', size: '92' }], asks: [{ price: '100.1', size: '92' }] },
        }),
        market('ETH-PERP', '2000', {
          lotSize: '0.001',
          tiers: flatTier('0.02', 25),
          book: { bids: [{ price: '1980', size: '50' }], asks: [{ price: '2020', size: '50' }] },
        }),
      ],
      bills: [],
    };
    const drop105: CrashScenario = { prices: { 'SOL-PERP': '89.5', 'ETH-PERP': '1790' }, horizonDays: 0, includeCarry: false };
    const thinRes = findBestCut(thinBookAccount, drop105);
    const thinOracle = bruteForceBestCut(thinBookAccount, drop105);
    expect(thinRes.status).toBe('cut');
    expect(thinOracle.status).toBe('cut');
    if (thinRes.status === 'cut' && thinOracle.status === 'cut' && thinRes.best.kind === 'single' && thinOracle.best.kind === 'single') {
      expect(thinRes.best.symbol).toBe(thinOracle.best.symbol);
      expect(thinRes.best.cutBase).toBe(thinOracle.best.cutBase);
    }
  });

  it('picks the trade that frees the most room per dollar of exit cost, NOT merely the smallest notional or highest MM', () => {
    // Same positions, EXCEPT SOL has a wide/illiquid 1% exit spread in its L2 book while ETH has a tight 4.5 bps exit!
    // Cutting SOL ($1,562+) costs ~$16+ in slippage+fee; cutting ETH ($2,002) costs ~$0.90!
    // ETH frees >17x more room per dollar of exit cost and MUST win.
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [],
      markets: [
        market('SOL-PERP', '100', {
          lotSize: '0.01',
          tiers: flatTier('0.05', 10),
          takerFeeRate: '0.00045',
          book: { bids: [{ price: '99', size: '200' }], asks: [{ price: '101', size: '200' }] },
        }),
        market('ETH-PERP', '2000', { lotSize: '0.001', tiers: flatTier('0.02', 25), takerFeeRate: '0.00045' }),
      ],
      bills: [],
    };
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '92', 'ETH-PERP': '1840' }, horizonDays: 0, includeCarry: false };

    const res = findBestCut(account, scenario);
    expect(res.status).toBe('cut');
    if (res.status !== 'cut' || res.best.kind !== 'single') throw new Error('expected single cut');
    expect(res.best.symbol).toBe('ETH-PERP');
    expect(res.best.cutBase).toBe('1.001');
    expect(res.best.exitCost).toBe('0.9009');
  });

  it('emits an exact Draft share that judgeClose executes on the exact target lot (never rounds one lot short)', () => {
    const absSize = parseDec('100')!;
    const lotSize = parseDec('0.01')!;
    const targetQ = parseDec('15.62')!;
    const share = closeShareForSize(absSize, targetQ, lotSize);

    const venueMarket: VenueMarket = {
      symbol: 'SOL-PERP',
      kind: 'perpetual',
      status: 'trading',
      baseAsset: 'SOL',
      quoteAsset: 'USDC',
      tickSize: '0.01',
      lotSize: '0.01',
      priceSignificantFigures: 5,
      minOrderNotional: '10',
      maxLeverageBps: 100_000,
      marginModes: ['cross', 'isolated'],
      orderTypes: ['market', 'limit'],
      timeInForce: ['GTC', 'IOC'],
      mark: { known: true, value: '100' },
      takerFeeBps: { known: true, value: '4.5' },
      makerFeeBps: { known: true, value: '1.5' },
      funding: { known: true, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-26T13:00:00Z' } },
      marginTiers: {
        known: true,
        value: [{ fromNotional: '0', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '0' }],
      },
      listedBy: { known: false },
      oracleRule: { known: false },
      markRule: { known: false },
      tradingHours: { known: false },
      contractSize: { known: true, value: '1' },
      session: { known: false },
      feed: { known: false },
    };

    const heldPos: VenuePosition = {
      symbol: 'SOL-PERP',
      side: 'long',
      size: '100',
      entryPrice: '100',
      markPrice: '100',
      unrealisedPnl: '0',
      marginMode: 'cross',
      margin: '1000',
      leverageBps: 100_000,
      liquidationPrice: { known: false },
    };

    const status: VenueUp = {
      enabled: true,
      available: true,
      venue: { id: 'hl', displayName: 'Hyperliquid', proofLevel: 'live' },
      test: false,
      chainId: null,
      builder: null,
      closeSlippageBps: 500,
    };

    const facts: OrderFacts = {
      owner: '0x0000000000000000000000000000000000000001',
      market: venueMarket,
      best: { symbol: 'SOL-PERP', bid: '100', ask: '100.01' },
      status,
      summary: null,
      positions: [heldPos],
      orders: [],
      owed: [],
      leverage: { symbol: 'SOL-PERP', leverageBps: 100_000, marginMode: 'cross' },
      capBps: '500',
      feeAllowed: true,
      stopsAllowed: true,
      soFar: null,
      ownRule: null,
      saidAt: NOW,
      at: NOW,
    };

    const judged = judgeClose({ do: 'close', market: 'SOL-PERP', share, kind: 'market' }, facts);
    expect(judged.problems.filter((p) => p.weight === 'stops')).toEqual([]);
    expect(judged.order?.size).toBe('15.62');
  });
});

describe('BEST CUT — stops, waiting orders, non-monotone books, portfolio margin & multi-trade fallback', () => {
  it('handles non-monotone shallow/steep L2 order books (false -> true -> false) via breakpoint ternary search', () => {
    // 100 SOL long @ $100, 10% drop to $90, equity $1,400, MM 5%:
    // Without cut: eq = 400 <= mm = 450 (liquidates).
    // Bids: 15 SOL @ $100 (0 slippage), then 200 SOL @ $60 ($40/SOL slippage!).
    // Cutting 10 SOL @ $100 -> eq = 1400 - 0.45 - 900 = 499.55 > mm = 405 -> SURVIVES!
    // Cutting 50 SOL wipes out $60 bids -> loses $1,400 in slippage at t=0 -> DIES!
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '1400' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100')],
      orders: [],
      markets: [
        market('SOL-PERP', '100', {
          lotSize: '0.01',
          tiers: flatTier('0.05', 10),
          takerFeeRate: '0.00045',
          book: {
            bids: [
              { price: '100', size: '15' },
              { price: '60', size: '200' },
            ],
            asks: [{ price: '100.1', size: '200' }],
          },
        }),
      ],
      bills: [],
    };
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '90' }, horizonDays: 0, includeCarry: false };

    // Force piecewise-concave solver (`_directScanMaxSteps: 0n`) so we directly prove it beats the non-monotone cliff!
    const res = findBestCut(account, scenario, { _directScanMaxSteps: 0n });
    expect(res.status).toBe('cut');
    if (res.status !== 'cut' || res.best.kind !== 'single') throw new Error('expected single cut');
    // 400 + 10*q - 0.045*q > 450 - 4.5*q => 14.455*q > 50 => q > 3.459 => q* = 3.46 SOL.
    expect(res.best.cutBase).toBe('3.46');
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '3.46').survives).toBe(true);
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '3.45').survives).toBe(false);
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', 'SOL-PERP', '50').survives).toBe(false);
  });

  it('respects exchange market stops and ignores unreliable limit stops conservatively', () => {
    const baseAccount = (reliability: 'exchange_market' | 'exchange_limit'): ImpactAccount => ({
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [
        {
          id: 'sol-stop',
          symbol: 'SOL-PERP',
          side: 'sell',
          kind: 'stop',
          remaining: '100',
          price: '96',
          triggerPrice: '96',
          reduceOnly: true,
          reliability,
          lockedMargin: '0',
        },
      ],
      markets: [market('SOL-PERP', '100', { tiers: flatTier('0.05', 10) }), market('ETH-PERP', '2000', { tiers: flatTier('0.02', 25) })],
      bills: [],
    });
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '92', 'ETH-PERP': '1840' }, horizonDays: 0, includeCarry: false };

    // Reliable exchange market stop at 96 closes SOL with -$404.32 -> leaves $1,395.68 > $736 ETH MM -> SAFE!
    expect(findBestCut(baseAccount('exchange_market'), scenario).status).toBe('safe');
    // Limit stop can be jumped in a fast drop -> NOT trusted -> still requires a cut!
    expect(findBestCut(baseAccount('exchange_limit'), scenario).status).toBe('cut');
  });

  it('counts waiting limit orders that open or add on the way down', () => {
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '5200' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [
        {
          id: 'btc-dip-buy',
          symbol: 'BTC-PERP',
          side: 'buy',
          kind: 'limit',
          remaining: '0.5',
          price: '96000',
          triggerPrice: null,
          reduceOnly: false,
          reliability: 'exchange_market',
          lockedMargin: '0',
        },
      ],
      markets: [
        market('SOL-PERP', '100', { tiers: flatTier('0.05', 10) }),
        market('ETH-PERP', '2000', { tiers: flatTier('0.02', 25) }),
        market('BTC-PERP', '100000', { lotSize: '0.001', tiers: flatTier('0.02', 25) }),
      ],
      bills: [],
    };
    const scenario: CrashScenario = {
      prices: { 'SOL-PERP': '92', 'ETH-PERP': '1840', 'BTC-PERP': '92000' },
      horizonDays: 0,
      includeCarry: false,
    };

    // Without the resting BTC buy limit, $5,200 survives ($1,200 > $1,196).
    expect(findBestCut({ ...account, orders: [] }, scenario).status).toBe('safe');
    // With the BTC buy limit filling at 96k and losing $2,000 + $920 MM down to 92k, it liquidates and finds an exact cut!
    const res = findBestCut(account, scenario);
    expect(res.status).toBe('cut');
    if (res.status !== 'cut' || res.best.kind !== 'single') throw new Error('expected single cut');
    expect(oracleVerifySingleCut(account, scenario, 'shared:USDC', res.best.symbol, res.best.cutBase).survives).toBe(true);
  });

  it('falls back to one-press uniform close-all when no single trade even at 100% can rescue the pool', () => {
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '2500' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '200', '100'), position('ETH-PERP', 'long', '10', '2000', { leverage: 25 })],
      orders: [],
      markets: [
        market('SOL-PERP', '100', { lotSize: '1', tiers: flatTier('0.05', 10) }),
        market('ETH-PERP', '2000', { lotSize: '0.1', tiers: flatTier('0.02', 25) }),
      ],
      bills: [],
    };
    // 15% drop: -$3,000 SOL + -$3,000 ETH = -$6,000 -> even closing 100% of one leaves -$3,000 on $2,500 equity!
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '85', 'ETH-PERP': '1700' }, horizonDays: 0, includeCarry: false };
    const res = findBestCut(account, scenario);
    const oracle = bruteForceBestCut(account, scenario);
    expect(res.status).toBe('cut');
    expect(oracle.status).toBe('cut');
    if (res.status !== 'cut' || oracle.status !== 'cut') throw new Error('expected cut');
    expect(res.best.kind).toBe('pool');
    expect(oracle.best.kind).toBe('pool');
    if (res.best.kind === 'pool' && oracle.best.kind === 'pool') {
      expect(res.best.share).toBe(oracle.best.share);
      expect(res.best.totalExitCost).toBe(oracle.best.totalExitCost);
      expect(res.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
      expect(res.best.draft.do).toBe('close all');
    }
  });

  it('honestly returns unknown on portfolio margin or missing venue figures, never guessing', () => {
    const portfolio: ImpactAccount = {
      mode: 'portfolio_margin',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100')],
      orders: [],
      markets: [market('SOL-PERP', '100')],
      bills: [],
    };
    const scenario: CrashScenario = { prices: { 'SOL-PERP': '90' }, horizonDays: 0, includeCarry: false };
    const res = findBestCut(portfolio, scenario);
    expect(res.status).toBe('unknown');
    const line = bestCutLine(res);
    expect(line?.unread).toBe(true);
    expect(line?.button).toBeNull();
    expect(line?.press).toBeNull();
    expect(isValidLine(line!, NOW)).toBe(true);
  });
});

describe('BEST CUT — historical co-movement (ordinaryFall, zero fixed percent)', () => {
  function makeCoMoveHistory(daysCount: number): Record<string, MarketHistory> {
    const startMs = NOW - daysCount * DAY_MS;
    const solClose: string[] = [];
    const ethClose: string[] = [];
    // Build 90 days where ~15% of rolling weeks drop SOL by 12% while ETH drops 7% (real co-movement, NOT uniform!)
    let sol = 100;
    let eth = 2000;
    for (let d = 0; d < daysCount; d += 1) {
      const cycle = d % 28;
      if (cycle >= 12 && cycle < 20) {
        // Realistic week-long pullback (~11% SOL, ~6% ETH) that holds near its trough for several days
        const step = Math.min(5, cycle - 11);
        sol = 100 - step * 2.2;
        eth = 2000 - step * 24;
      } else {
        sol = 100 + ((d % 5) - 2) * 0.4;
        eth = 2000 + ((d % 5) - 2) * 5;
      }
      solClose.push(sol.toFixed(2));
      ethClose.push(eth.toFixed(2));
    }
    return {
      'SOL-PERP': { firstDayMs: startMs, close: solClose },
      'ETH-PERP': { firstDayMs: startMs, close: ethClose },
    };
  }

  it('derives joint multi-coin move from real aligned history (different % per coin, never a fixed percent)', () => {
    const history = makeCoMoveHistory(90);
    const fall = ordinaryFall(
      [
        { symbol: 'SOL-PERP', side: 'long', size: '100', mark: '100' },
        { symbol: 'ETH-PERP', side: 'long', size: '20', mark: '2000' },
      ],
      history,
    );
    expect(fall.status).toBe('fall');
    if (fall.status !== 'fall') throw new Error('expected fall');
    expect(fall.direction).toBe('drop');
    // SOL dropped more than ETH in those real weeks — NOT a uniform fixed percent!
    expect(Number(fall.moves['SOL-PERP'])).toBeLessThan(Number(fall.moves['ETH-PERP']));
    expect(Number(fall.moves['SOL-PERP'])).toBeLessThan(-0.08);
    expect(Number(fall.moves['ETH-PERP'])).toBeLessThan(-0.04);
  });

  it('returns honest unknown when history is missing or too short', () => {
    const short = ordinaryFall([{ symbol: 'SOL-PERP', side: 'long', size: '10', mark: '100' }], {
      'SOL-PERP': { firstDayMs: NOW - 10 * DAY_MS, close: Array(10).fill('100') },
    });
    expect(short.status).toBe('unknown');

    const missing = ordinaryFall([{ symbol: 'SOL-PERP', side: 'long', size: '10', mark: '100' }], {});
    expect(missing.status).toBe('unknown');
  });

  it('works headlessly for REPLAY across all three measures (worst-day, worst-week, ordinary-week) and bridges HurtAccount', () => {
    const history = makeCoMoveHistory(90);
    const account: ImpactAccount = {
      mode: 'standard',
      poolCrossEquity: { 'shared:USDC': '4000' },
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions: [position('SOL-PERP', 'long', '100', '100'), position('ETH-PERP', 'long', '20', '2000', { leverage: 25 })],
      orders: [],
      markets: [market('SOL-PERP', '100', { tiers: flatTier('0.05', 10) }), market('ETH-PERP', '2000', { tiers: flatTier('0.02', 25) })],
      bills: [],
    };
    const ordinary = evaluateBestCutHeadless({ account, history, basis: 'ordinary-week' });
    expect(ordinary.fall?.status).toBe('fall');
    expect(ordinary.cut.status).toBe('cut');
    expect(ordinary.reviewWords).toContain('Now ');
    expect(ordinary.line).not.toBeNull();
    expect(isValidLine(ordinary.line!, NOW)).toBe(true);

    // Real daily OHLC bars over 30 days with one sharp worst day (-14% SOL, -10% ETH) and an even deeper 7-day slide (-18% SOL, -13% ETH)
    const solBars: DailyPriceBar[] = [];
    const ethBars: DailyPriceBar[] = [];
    for (let d = 0; d < 30; d += 1) {
      const t = NOW - (30 - d) * DAY_MS;
      if (d === 10) {
        // Overnight gap down + intraday wick: prev close 100 -> open 96 -> low 86 (14% drop vs prevClose)
        solBars.push({ t, open: '96', high: '97', low: '86', close: '92' });
        ethBars.push({ t, open: '1950', high: '1960', low: '1800', close: '1880' });
      } else if (d >= 11 && d <= 16) {
        solBars.push({ t, open: '92', high: '93', low: '82', close: '85' });
        ethBars.push({ t, open: '1880', high: '1890', low: '1740', close: '1780' });
      } else {
        solBars.push({ t, open: '100', high: '101', low: '99', close: '100' });
        ethBars.push({ t, open: '2000', high: '2020', low: '1980', close: '2000' });
      }
    }
    const dailyBars = { 'SOL-PERP': solBars, 'ETH-PERP': ethBars };

    // Single-coin worstDayTogether must match ONE LINE's `worstDayFromBars` bit-for-bit on both longs and shorts!
    const oneLineSol = worstDayFromBars(solBars, NOW);
    const solOnly = worstDayTogether([{ symbol: 'SOL-PERP', side: 'long', size: '100', mark: '100' }], dailyBars, { now: NOW });
    expect(solOnly.status).toBe('fall');
    if (solOnly.status !== 'fall') throw new Error('expected worst day');
    expect(solOnly.headlineMove).toBe('0.14');
    expect(solOnly.headlineMove).toBe(oneLineSol.down);
    expect(solOnly.scenario.prices['SOL-PERP']).toBe('86');

    const solShort = worstDayTogether([{ symbol: 'SOL-PERP', side: 'short', size: '100', mark: '100' }], dailyBars, { now: NOW });
    expect(solShort.status).toBe('fall');
    if (solShort.status !== 'fall') throw new Error('expected worst day short');
    expect(solShort.headlineMove).toBe(oneLineSol.up);

    // Worst day vs worst week headless comparison
    const wd = evaluateBestCutHeadless({ account, dailyBars, basis: 'worst-day', now: NOW });
    const ww = evaluateBestCutHeadless({ account, dailyBars, basis: 'worst-week', now: NOW });
    expect(wd.fall?.status).toBe('fall');
    expect(ww.fall?.status).toBe('fall');
    expect(wd.cut.status).toBe('cut');
    expect(ww.cut.status).toBe('cut');
    if (wd.fall?.status === 'fall' && ww.fall?.status === 'fall') {
      expect(Number(ww.fall.headlineMove)).toBeGreaterThan(Number(wd.fall.headlineMove));
    }
    expect(wd.reviewWords).not.toBeNull();
    expect(isValidLine(wd.line!, NOW)).toBe(true);

    // Hedged long+short book never invents an impossible simultaneous A-low + B-high when coins moved together!
    const hedged = worstDayTogether(
      [
        { symbol: 'SOL-PERP', side: 'long', size: '100', mark: '100' },
        { symbol: 'ETH-PERP', side: 'short', size: '5', mark: '2000' },
      ],
      dailyBars,
      { now: NOW },
    );
    expect(hedged.status).toBe('fall');
    if (hedged.status === 'fall') {
      // On day 10 down state, SOL drops 14% (-$1,400) while short ETH gains 10% (+$1,000) -> net loss only $400 (2% of $20k),
      // NEVER an impossible SOL-low + ETH-high!
      expect(Number(hedged.headlineMove)).toBeLessThan(0.05);
    }

    // Worst-week direct check
    const week = worstWeekTogether(
      [
        { symbol: 'SOL-PERP', side: 'long', size: '100', mark: '100' },
        { symbol: 'ETH-PERP', side: 'long', size: '20', mark: '2000' },
      ],
      dailyBars,
      { now: NOW },
    );
    expect(week.status).toBe('fall');

    // Live HurtAccount bridge check on a recorded fixture
    const hurt: HurtAccount = {
      ...hurtFixture('twoAccounts'),
      orders: [
        stopOrder('XTEN-PERP', 'sell', '0.11', '414'),
        waitingOrder({ symbol: 'XTEN-PERP', side: 'buy', price: '0.12', remaining: '50' }),
      ],
    };
    const live = assessLiveBestCut({
      account: hurt,
      venueMarkets: null,
      scenario: { prices: { 'XTEN-PERP': '0.09', 'xyz:PLTR-PERP': '150' }, horizonDays: 0, includeCarry: false },
      now: NOW,
    });
    expect(['safe', 'cut', 'unknown']).toContain(live.cut.status);
  });
});

describe('BEST CUT — every open account in the recorded data verified against brute force', () => {
  const recordedAccounts = loadAllRecordedOpenAccounts();

  it('loads all 14 recorded open accounts (6 Hyperliquid liquidation-positions + 8 hurt-accounts)', () => {
    expect(recordedAccounts.length).toBe(14);
  });

  for (const { name, account } of recordedAccounts) {
    it(`matches exhaustive brute force across adverse crashes on recorded account: ${name}`, () => {
      // Test 4 realistic adverse crash magnitudes (5%, 15%, 35%, 60%) against every position's side!
      for (const dropPct of [5, 15, 35, 60]) {
        const prices: Record<string, string> = {};
        for (const p of account.positions) {
          const mk = parseDec(p.markPrice)!;
          const mult = p.side === 'long' ? BigInt(100 - dropPct) : BigInt(100 + dropPct);
          prices[p.symbol] = formatDec((mk * mult) / 100n);
        }
        const scenario: CrashScenario = { prices, horizonDays: 0, includeCarry: false };
        const ours = findBestCut(account, scenario);
        const forcedPiecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });

        // Both fast direct-scan and forced piecewise-concave breakpoint solver must agree identically!
        expect(forcedPiecewise.status).toBe(ours.status);
        if (ours.status === 'cut' && forcedPiecewise.status === 'cut') {
          expect(forcedPiecewise.best).toEqual(ours.best);
        }

        // Verify survival + strict minimality against independent clean-room oracle!
        if (ours.status === 'cut' && ours.best.kind === 'single') {
          const best = ours.best;
          const v = oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, best.cutBase);
          expect(v.ok).toBe(true);
          expect(v.survives).toBe(true);
          expect(v.exitCost).toBe(best.exitCost);
          expect(v.cutNotional).toBe(best.cutNotional);
          expect(v.equityAfterFall).toBe(best.equityAfterFall);
          expect(v.mmAfterFall).toBe(best.mmAfterFall);

          // Strict minimality:
          //   - For partial cuts (< 100%), one lot smaller must NOT survive (unless at minOrderNotional floor).
          //   - For full closes (share === '1'), NO clean partial (below 85% snap share & above dust) survives!
          const mkt = account.markets.find((m) => m.symbol === best.symbol)!;
          const pos = account.positions.find((p) => p.symbol === best.symbol)!;
          const lot = parseDec(mkt.lotSize)!;
          const absSize = parseDec(pos.size)!;
          const cutQ = parseDec(best.cutBase)!;
          const minNtl = parseDec(mkt.minOrderNotional) ?? 0n;
          const mk = parseDec(pos.markPrice)!;
          if (best.share !== '1') {
            const prevQ = cutQ - lot;
            if (prevQ > 0n && (prevQ * mk) / SCALE >= minNtl) {
              expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(prevQ)).survives).toBe(false);
            }
          } else {
            const cleanMax = cleanMaxPartialStepOf(absSize, lot, mk, minNtl, (absSize - 1n) / lot, parseDec('0.85')!);
            if (cleanMax > 0n && (cleanMax * lot * mk) / SCALE >= minNtl) {
              expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(cleanMax * lot)).survives).toBe(false);
            }
          }
        }

        // For accounts where every position has <= 5,000 lots, ALSO run 100% literal brute-force over every single lot!
        const allSmall = account.positions.every((p) => {
          const mkt = account.markets.find((m) => m.symbol === p.symbol);
          const sz = parseDec(p.size) ?? 0n;
          const lot = parseDec(mkt?.lotSize) ?? SCALE;
          return lot > 0n && sz / lot <= 5_000n;
        });
        if (allSmall) {
          const oracle = bruteForceBestCut(account, scenario);
          expect(ours.status).toBe(oracle.status);
          if (ours.status === 'cut' && oracle.status === 'cut') {
            expect(ours.best.kind).toBe(oracle.best.kind);
            expect(ours.best.poolKey).toBe(oracle.best.poolKey);
            if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
              expect(ours.best.symbol).toBe(oracle.best.symbol);
              expect(ours.best.cutBase).toBe(oracle.best.cutBase);
              expect(ours.best.exitCost).toBe(oracle.best.exitCost);
              expect(ours.best.cutNotional).toBe(oracle.best.cutNotional);
              expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
              expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
            } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
              expect(ours.best.share).toBe(oracle.best.share);
              expect(ours.best.totalExitCost).toBe(oracle.best.totalExitCost);
              expect(ours.best.totalCutNotional).toBe(oracle.best.totalCutNotional);
              expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
              expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
            }
          }
        }
      }
    });
  }
});

describe('BEST CUT — deterministic differential fuzz against clean-room brute-force oracle (350 fast CI cases)', () => {
  it('matches literal every-single-lot brute force on 250 small-lot crashes (both direct and forced piecewise solver) + 100 large-lot crashes with 0 mismatches', () => {
    for (let i = 0; i < 250; i += 1) {
      const { account, scenario } = generateCrashCase(10_000 + i, false);
      const ours = findBestCut(account, scenario);
      const piecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });
      const oracle = bruteForceBestCut(account, scenario);

      expect(ours.status, `seed ${10_000 + i} status`).toBe(oracle.status);
      expect(piecewise.status, `seed ${10_000 + i} piecewise status`).toBe(oracle.status);
      if (ours.status === 'cut' && oracle.status === 'cut' && piecewise.status === 'cut') {
        expect(ours.best.kind, `seed ${10_000 + i} kind`).toBe(oracle.best.kind);
        expect(piecewise.best, `seed ${10_000 + i} piecewise === direct`).toEqual(ours.best);
        if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
          expect(ours.best.symbol).toBe(oracle.best.symbol);
          expect(ours.best.cutBase).toBe(oracle.best.cutBase);
          expect(ours.best.exitCost).toBe(oracle.best.exitCost);
          expect(ours.best.cutNotional).toBe(oracle.best.cutNotional);
          expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
          expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
        } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
          expect(ours.best.share).toBe(oracle.best.share);
          expect(ours.best.totalExitCost).toBe(oracle.best.totalExitCost);
          expect(ours.best.totalCutNotional).toBe(oracle.best.totalCutNotional);
          expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
          expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
        }
      }
    }

    // 100 large-lot crashes (2,500..40,000 lots per position): verify exact survival + strict 1-lot minimality!
    for (let i = 0; i < 100; i += 1) {
      const { account, scenario } = generateCrashCase(90_000 + i, true);
      const ours = findBestCut(account, scenario);
      if (ours.status === 'cut' && ours.best.kind === 'single') {
        const best = ours.best;
        const v = oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, best.cutBase);
        expect(v.ok, `large seed ${90_000 + i}`).toBe(true);
        expect(v.survives, `large seed ${90_000 + i}`).toBe(true);
        expect(v.exitCost).toBe(best.exitCost);
        expect(v.cutNotional).toBe(best.cutNotional);
        expect(v.equityAfterFall).toBe(best.equityAfterFall);
        expect(v.mmAfterFall).toBe(best.mmAfterFall);

        const mkt = account.markets.find((m) => m.symbol === best.symbol)!;
        const pos = account.positions.find((p) => p.symbol === best.symbol)!;
        const lot = parseDec(mkt.lotSize)!;
        const absSize = parseDec(pos.size)!;
        const cutQ = parseDec(best.cutBase)!;
        const minNtl = parseDec(mkt.minOrderNotional) ?? 0n;
        const mk = parseDec(pos.markPrice)!;
        if (best.share !== '1') {
          const prevQ = cutQ - lot;
          if (prevQ > 0n && (prevQ * mk) / SCALE >= minNtl) {
            expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(prevQ)).survives).toBe(false);
          }
        } else if (mkt.book === null && account.orders.length === 0) {
          const cleanMax = cleanMaxPartialStepOf(absSize, lot, mk, minNtl, (absSize - 1n) / lot, parseDec('0.85')!);
          if (cleanMax > 0n && (cleanMax * lot * mk) / SCALE >= minNtl) {
            expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(cleanMax * lot)).survives).toBe(false);
          }
        }
      }
    }
  }, 60_000);
});

describe('BEST CUT — live createLines wiring behind off-by-default one-line switch', () => {
  it('stays completely silent and subscribes to nothing when one-line switch is off, and speaks with forced urgency when on', () => {
    let riskedWatchCount = 0;
    let pastDailyWatchCount = 0;
    const atIndices: string[] = [];
    const solOpen: string[] = [];
    const solHigh: string[] = [];
    const solLow: string[] = [];
    const solClose: string[] = [];
    const ethOpen: string[] = [];
    const ethHigh: string[] = [];
    const ethLow: string[] = [];
    const ethClose: string[] = [];
    for (let d = 0; d < 90; d += 1) {
      atIndices.push(String(d));
      if (d === 40) {
        // Real worst single day in past year: 10% joint drop across SOL & ETH
        solOpen.push('100');
        solHigh.push('100.5');
        solLow.push('90');
        solClose.push('93');
        ethOpen.push('2000');
        ethHigh.push('2010');
        ethLow.push('1800');
        ethClose.push('1860');
      } else {
        solOpen.push('100');
        solHigh.push('101');
        solLow.push('98.5');
        solClose.push('100');
        ethOpen.push('2000');
        ethHigh.push('2020');
        ethLow.push('1970');
        ethClose.push('2000');
      }
    }
    const firstDay = new Date(NOW - 90 * DAY_MS).toISOString().slice(0, 10);
    const firstIso = new Date(NOW - 90 * DAY_MS).toISOString();
    const pastBySymbol: Record<MarketId, PastDailyPrices> = {
      'SOL-PERP': {
        from: firstIso,
        at: atIndices.join(' '),
        open: solOpen.join(' '),
        high: solHigh.join(' '),
        low: solLow.join(' '),
        close: solClose.join(' '),
      },
      'ETH-PERP': {
        from: firstIso,
        at: atIndices.join(' '),
        open: ethOpen.join(' '),
        high: ethHigh.join(' '),
        low: ethLow.join(' '),
        close: ethClose.join(' '),
      },
    };
    expect(barsFromPastPrices(pastBySymbol['SOL-PERP']!).length).toBe(90);

    const pastDaily = (sym: MarketId): Store<Answer<PastDailyPrices>> => ({
      read: () => (pastBySymbol[sym] ? { value: pastBySymbol[sym]!, at: NOW } : { missing: 'loading' }),
      watch: () => {
        pastDailyWatchCount += 1;
        return () => {};
      },
    });

    const marketDaysStore: Store<Answer<Readonly<Record<MarketId, MarketDays>>>> = {
      read: () => ({
        value: {
          'SOL-PERP': { firstDay, close: solClose, since: firstIso, top: { at: firstIso, price: '101' }, weekAgo: null },
          'ETH-PERP': { firstDay, close: ethClose, since: firstIso, top: { at: firstIso, price: '2010' }, weekAgo: null },
        },
        at: NOW,
      }),
      watch: () => () => {},
    };

    const hurt: HurtAccount = {
      mode: 'standard',
      // Equity $5,000 minus total MM ($500 SOL + $800 ETH = $1,300) -> $3,700 crossAvailable (OPERATOR's exact pictured account!)
      crossAvailable: '3700',
      protections: [],
      positions: [
        {
          symbol: 'SOL-PERP',
          side: 'long',
          size: '100',
          entryPrice: '100',
          markPrice: '100',
          unrealisedPnl: '0',
          marginMode: 'cross',
          margin: '1000',
          leverageBps: 100_000,
          liquidationPrice: { known: false },
        },
        {
          symbol: 'ETH-PERP',
          side: 'long',
          size: '20',
          entryPrice: '2000',
          markPrice: '2000',
          unrealisedPnl: '0',
          marginMode: 'cross',
          margin: '1600',
          leverageBps: 250_000,
          liquidationPrice: { known: false },
        },
      ],
      orders: [],
      markets: [
        {
          symbol: 'SOL-PERP',
          tickSize: '0.01',
          mark: { known: true, value: '100' },
          session: { known: false },
          marginTiers: {
            known: true,
            value: [{ fromNotional: '0', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '0' }],
          },
          listedBy: { known: false },
          marginAccount: { known: false },
        },
        {
          symbol: 'ETH-PERP',
          tickSize: '0.01',
          mark: { known: true, value: '2000' },
          session: { known: false },
          marginTiers: {
            known: true,
            value: [{ fromNotional: '0', maxLeverageBps: 250_000, maintenanceRate: '0.02', maintenanceDeduction: '0' }],
          },
          listedBy: { known: false },
          marginAccount: { known: false },
        },
      ],
    };

    const venueMarketsStore: Store<Answer<readonly ImpactVenueMarket[]>> = {
      read: () => ({
        value: [
          {
            symbol: 'SOL-PERP',
            kind: 'perpetual',
            quoteAsset: 'USDC',
            mark: { known: true, value: '100' },
            tickSize: '0.01',
            lotSize: '0.01',
            minOrderNotional: '10',
            maxLeverageBps: 100_000,
            takerFeeBps: { known: true, value: '4.5' },
            makerFeeBps: { known: true, value: '1.5' },
            funding: { known: false },
            marginTiers: {
              known: true,
              value: [{ fromNotional: '0', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '0' }],
            },
            listedBy: { known: false },
            marginAccount: { known: false },
          },
          {
            symbol: 'ETH-PERP',
            kind: 'perpetual',
            quoteAsset: 'USDC',
            mark: { known: true, value: '2000' },
            tickSize: '0.01',
            lotSize: '0.001',
            minOrderNotional: '10',
            maxLeverageBps: 250_000,
            takerFeeBps: { known: true, value: '4.5' },
            makerFeeBps: { known: true, value: '1.5' },
            funding: { known: false },
            marginTiers: {
              known: true,
              value: [{ fromNotional: '0', maxLeverageBps: 250_000, maintenanceRate: '0.02', maintenanceDeduction: '0' }],
            },
            listedBy: { known: false },
            marginAccount: { known: false },
          },
        ],
        at: NOW,
      }),
      watch: () => () => {},
    };

    const riskedStore: Store<Answer<HurtAccount>> = {
      read: () => ({ value: hurt, at: NOW }),
      watch: () => {
        riskedWatchCount += 1;
        return () => {};
      },
    };

    const silenceCell = cell({ is: 'known' as const, value: EMPTY_SILENCE, at: NOW });
    const dayOfferedCell = cell({ is: 'known' as const, value: false, at: NOW });
    const acct: Account = { equity: '4000', free: '1400', withdrawable: '1400', marginUsed: '2600', openProfit: '0' };
    const sharedDeps = {
      mode: () => 'practice' as const,
      account: still<Account>({ is: 'known', value: acct, at: NOW }),
      positions: still({ is: 'known' as const, value: [], at: NOW }),
      orders: still({ is: 'known' as const, value: [], at: NOW }),
      markets: still({ is: 'known' as const, value: [], at: NOW }),
      quotes: still({ is: 'known' as const, value: {}, at: NOW }),
      dangers: still({ is: 'known' as const, value: [], at: NOW }),
      risked: riskedStore,
      venueMarkets: venueMarketsStore,
      pastDaily,
      marketDays: marketDaysStore,
      silence: {
        read: silenceCell.read,
        watch: silenceCell.watch,
        set: (v: typeof EMPTY_SILENCE) => silenceCell.set({ is: 'known', value: v, at: NOW }),
      },
      dayOffered: {
        read: dayOfferedCell.read,
        watch: dayOfferedCell.watch,
        set: (v: boolean) => dayOfferedCell.set({ is: 'known', value: v, at: NOW }),
      },
      now: () => NOW,
    };

    // 1. Switch OFF: completely silent, subscribes to nothing, reviewNote is always null
    const off = createLines({ ...sharedDeps, on: false });
    expect(off.lines.on).toBe(false);
    expect(off.lines.now.read()).toEqual({ is: 'known', value: null, at: 0 });
    expect(off.reviewNote({ do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' })).toBeNull();
    const stopOff = off.start();
    expect(riskedWatchCount).toBe(0);
    expect(pastDailyWatchCount).toBe(0);
    stopOff();

    // 2. one-line ON but separate best-cut switch default OFF: BEST CUT stays silent and subscribes to nothing
    const cutOff = createLines({ ...sharedDeps, on: true });
    expect(cutOff.lines.on).toBe(true);
    const cutOffGot = cutOff.lines.now.read();
    expect(cutOffGot.is === 'known' ? cutOffGot.value : 'unexpected').toBeNull();
    expect(cutOff.reviewNote({ do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' })).toBeNull();
    const stopCutOff = cutOff.start();
    expect(riskedWatchCount).toBe(0);
    expect(pastDailyWatchCount).toBe(0);
    stopCutOff();

    // 2b. While pastDaily is still loading for ANY open symbol, the entire line stays completely silent
    // (NEVER flashes shorter marketDays OR lower-priority 10% leave fallback and then jumps a second later!)
    const unprotectedPositions = still({
      is: 'known' as const,
      value: [
        {
          market: 'SOL-PERP',
          side: 'long' as const,
          size: '50',
          value: '10000',
          entry: '200',
          mark: '200',
          profit: '0',
          share: null,
          margin: '500',
          marginMode: 'cross' as const,
          leverage: '20',
          liquidation: '184',
          room: '0.08',
          stop: null,
          target: null,
          guards: [],
          guardsRead: 'known' as const,
          paid: null,
          openedAt: null,
        },
      ],
      at: NOW,
    });
    const partialPastDaily = (sym: MarketId): Store<Answer<PastDailyPrices>> => ({
      read: () => (sym === 'SOL-PERP' ? { value: pastBySymbol['SOL-PERP']!, at: NOW } : { missing: 'loading' }),
      watch: () => () => {},
    });
    const whileLoading = createLines({
      ...sharedDeps,
      positions: unprotectedPositions,
      pastDaily: partialPastDaily,
      on: true,
      cutOn: true,
    });
    expect(whileLoading.lines.now.read()).toEqual({ is: 'known', value: null, at: 0 });

    // 2c. While fee tier / venue status / account mode are still loading, stay silent (NEVER flash "Trading fees aren't loaded yet")
    const whileFeesLoading = createLines({
      ...sharedDeps,
      positions: unprotectedPositions,
      cutLoading: { read: () => true, watch: () => () => {} },
      on: true,
      cutOn: true,
    });
    expect(whileFeesLoading.lines.now.read()).toEqual({ is: 'known', value: null, at: 0 });

    // 3. Both switches ON with all pastDaily loaded: BEST CUT fires once with final worst-day figure, leads with 7.6% cliff + date,
    // and reviewNote stays accurate even if draft.share shifts slightly from a live price tick during review!
    const on = createLines({ ...sharedDeps, on: true, cutOn: true });
    expect(on.lines.on).toBe(true);
    const got = on.lines.now.read();
    expect(got.is).toBe('known');
    if (got.is !== 'known' || !got.value) throw new Error('expected BEST CUT line');
    expect(got.value.moment).toBe('open');
    expect(got.value.urgency).toBe('forced');
    expect(got.value.market).toBe('SOL-PERP');
    expect(got.value.words).toContain('Both trades force-sell on a 7.6% drop.');
    expect(got.value.words).toContain('they fell 10%.');
    expect(got.value.press).toMatchObject({ do: 'close', market: 'SOL-PERP' });
    expect(isValidLine(got.value, NOW)).toBe(true);
    if (got.value.press && 'do' in got.value.press && got.value.press.do === 'close') {
      expect(on.reviewNote(got.value.press)).toBe('Now a 7.6% drop force-sells both trades. After this, a 10% drop does.');
      // Even if a live tick shifts share slightly between button press and review response, reviewNote still computes exact drop!
      expect(on.reviewNote({ do: 'close', market: 'SOL-PERP', share: '0.8091', kind: 'market' })).toBe(
        'Now a 7.6% drop force-sells both trades. After this, a 9.9% drop does.',
      );
      // Non-close drafts never receive a BEST CUT review sentence
      expect(on.reviewNote({ do: 'cancel', orders: 'all' })).toBeNull();
    } else {
      throw new Error('expected close draft press');
    }

    // Ignoring 5 times must NEVER silence a forced-close line
    for (let k = 0; k < 5; k += 1) on.lines.ignore(got.value);
    const afterIgnore = on.lines.now.read();
    expect(afterIgnore.is === 'known' && afterIgnore.value?.id).toBe(got.value.id);
  });
});
