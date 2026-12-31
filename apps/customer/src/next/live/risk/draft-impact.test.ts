import { describe, expect, it } from 'vitest';
import { liquidationPriceOf, maintenanceMarginOf } from '@intafaced/venue-contracts';
import { assessInCrash as assessDraftImpact } from './crash-walk';
import {
  formatDec,
  mmOf,
  parseDec,
  singleMarketLiqPrice,
  type CrashScenario,
  type ImpactAccount,
  type ImpactBill,
  type ImpactDraft,
  type ImpactMarket,
  type ImpactOrder,
  type ImpactPosition,
  type MarginTier,
} from './draft-impact';

const SINGLE_TIER = (maxLev: number): readonly MarginTier[] => [
  {
    lowerBound: '0',
    maxLeverage: maxLev,
    maintenanceRate: formatDec(10n ** 18n / BigInt(2 * maxLev)),
    maintenanceDeduction: '0',
  },
];

const TWO_TIER_BTC: readonly MarginTier[] = [
  { lowerBound: '0', maxLeverage: 40, maintenanceRate: '0.0125', maintenanceDeduction: '0' },
  { lowerBound: '500000', maxLeverage: 20, maintenanceRate: '0.025', maintenanceDeduction: '6250' },
];

function mkt(symbol: string, mark: string, more: Partial<ImpactMarket> = {}): ImpactMarket {
  return {
    symbol,
    kind: 'perp',
    dex: '',
    collateralAsset: 'USDC',
    mark,
    tickSize: '0.1',
    lotSize: '0.001',
    minOrderNotional: '10',
    maxLeverage: 20,
    tiers: SINGLE_TIER(20),
    takerFeeRate: '0.00045',
    makerFeeRate: '0.00015',
    hourlyFundingRate: '0.0000125',
    crossWithdrawalFloorRate: '0.1',
    book: null,
    ...more,
  };
}

function pos(symbol: string, side: 'long' | 'short', size: string, mark: string, more: Partial<ImpactPosition> = {}): ImpactPosition {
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

function acct(more: Partial<ImpactAccount> = {}): ImpactAccount {
  return {
    mode: 'standard',
    poolCrossEquity: { 'shared:USDC': '20000' },
    tradingWithdrawable: '15000',
    safeOutsideCash: '0',
    cashReserve: '0',
    positions: [],
    orders: [],
    markets: [mkt('BTC-PERP', '90000', { maxLeverage: 40, tiers: TWO_TIER_BTC })],
    bills: [],
    ...more,
  };
}

/**
 * The fastest of five identical calls. A busy machine can only add time to a call, so one slow moment
 * spoils one call and not the answer, while a slower calculation is slow in all five.
 */
function fastestOf5<T>(run: () => T): { result: T; ms: number } {
  let ms = Infinity;
  let result!: T;
  for (let i = 0; i < 5; i += 1) {
    const t0 = performance.now();
    result = run();
    ms = Math.min(ms, performance.now() - t0);
  }
  return { result, ms };
}

describe('draft-impact (WHAT KILLS ME)', () => {
  it('agrees with @intafaced/venue-contracts maintenanceMarginOf and liquidationPriceOf across tiers', () => {
    const tiers = TWO_TIER_BTC;
    const contractTiers = tiers.map((t) => ({
      maintenanceRate: parseDec(t.maintenanceRate)!,
      maintenanceDeduction: parseDec(t.maintenanceDeduction)!,
    }));
    for (const notionalStr of ['10000', '500000', '1250000']) {
      const ntl = parseDec(notionalStr)!;
      expect(mmOf(tiers, ntl)).toBe(maintenanceMarginOf(contractTiers, ntl));
    }

    // Long liquidation check
    const size = parseDec('10')!; // 10 BTC @ 90,000 = 900,000 (tier 2)
    const mark = parseDec('90000')!;
    const eq = parseDec('80000')!;
    const totalMM = mmOf(tiers, parseDec('900000')!);
    const step = parseDec('0.1')!;
    const ours = singleMarketLiqPrice(tiers, size, mark, step, eq, totalMM);
    const cash = eq - parseDec('900000')!;
    const venueLiq = liquidationPriceOf({ tiers: contractTiers, size, cash, step });
    expect(ours).toEqual({ is: 'price', price: formatDec(venueLiq!) });
  });

  it('catches Rent on the 1st breaching from the 10% main-DEX withdrawal hold + live funding carry long before liquidation, and computes exact smallest cut', () => {
    // 10,000 equity, 10,000 withdrawable, 0 outside cash, Rent $2,500 due in 4 days.
    // Buying 1.0 BTC @ 90,000 at 20x cross:
    //   IM = 4,500, 10% withdrawal floor hold = 9,000 (> IM!), fee = 40.50,
    //   4 days of live BTC funding carry (0.0000125/hr * 24 * 4 = 0.0012) = 108.00.
    //   Post-draft equity = 9,959.50 (well above MM of 1,125 — nowhere near liquidation!),
    //   day-0 withdrawable = 959.50, day-4 available after funding = 851.50 -> Rent $2,500 is $1,648.50 short!
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '10000' },
      tradingWithdrawable: '10000',
      safeOutsideCash: '0',
      bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '2500', dueDays: 4 }],
    });
    const draft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      kind: 'market',
      leverage: 20,
      marginMode: 'cross',
      assumeFilled: true,
    };
    const res = assessDraftImpact(a, draft);
    expect(res.status).toBe('danger');
    expect(res.tradesInDanger).toHaveLength(0);
    expect(res.billsInDanger).toHaveLength(1);
    expect(res.billsInDanger[0]).toMatchObject({
      id: 'rent',
      statusBefore: 'covered',
      statusAfter: 'breached',
      putInDanger: true,
      beforeLiquidation: true,
      availableAfter: '851.5',
      shortfallAfter: '1648.5',
    });
    expect(res.smallestCut.is).toBe('cut');
    // Verify exactness to the single lotSize step (0.001 BTC):
    // Max safe size satisfies 10000 - (0.1 + 0.00045 + 0.0012) * 90000 * q >= 2500 => q <= 7500 / 9148.5 = 0.8198... => 0.819 BTC!
    expect(res.smallestCut.maxSafeSize).toBe('0.819');
    expect(res.smallestCut.minCutBase).toBe('0.181');
    expect(assessDraftImpact(a, { ...draft, size: '0.819' }).status).toBe('safe');
    expect(assessDraftImpact(a, { ...draft, size: '0.82' }).status).toBe('danger');
  });

  it('detects cross-margin contagion pulling another trade liquidation past its exchange stop and into <10% danger', () => {
    const eth = mkt('ETH-PERP', '3000', { tickSize: '0.1', lotSize: '0.01', maxLeverage: 20, tiers: SINGLE_TIER(20) });
    const btc = mkt('BTC-PERP', '90000', { tickSize: '0.1', lotSize: '0.001', maxLeverage: 40, tiers: TWO_TIER_BTC });
    const ethStop: ImpactOrder = {
      id: 'eth-stop',
      symbol: 'ETH-PERP',
      side: 'sell',
      kind: 'stop',
      remaining: '10',
      price: '2600',
      triggerPrice: '2600',
      reduceOnly: true,
      reliability: 'exchange_market',
      lockedMargin: '0',
    };
    // ETH long 10 @ 3,000 ($30k, MM=$750). Pool equity = $5,500 => ETH liq before ≈ $2,512.9 (below $2,600 stop -> safe!).
    // Adding 2 BTC cross @ 90,000 ($180k, MM=$2,250, fee=$81) leaves spare = 5500 - 81 - 750 - 2250 = 2419 -> ETH liq jumps to ~$2,751 (PAST $2,600 stop & <10% room!).
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '5500' },
      tradingWithdrawable: '2500',
      positions: [pos('ETH-PERP', 'long', '10', '3000', { leverage: 10 })],
      orders: [ethStop],
      markets: [btc, eth],
    });
    const draft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '2',
      kind: 'market',
      leverage: 20,
      marginMode: 'cross',
      assumeFilled: true,
    };
    const res = assessDraftImpact(a, draft);
    expect(res.status).toBe('danger');
    expect(res.tradesInDanger).toHaveLength(1);
    expect(res.tradesInDanger[0]!.symbol).toBe('ETH-PERP');
    expect(res.tradesInDanger[0]!.reasons).toContain('stop_invalidated');
    expect(res.tradesInDanger[0]!.reasons).toContain('near_liquidation');
    expect(res.smallestCut.is).toBe('cut');
    const safeSize = res.smallestCut.maxSafeSize!;
    expect(assessDraftImpact(a, { ...draft, size: safeSize }).status).toBe('safe');
    const oneMoreLot = formatDec(parseDec(safeSize)! + parseDec('0.001')!);
    expect(assessDraftImpact(a, { ...draft, size: oneMoreLot }).status).toBe('danger');
  });

  it('tracks unclamped withdrawable deficit honestly and never overstates freed cash on a partial close', () => {
    // Equity 1,500, existing cross BTC hold 2,000 (deficit -500, reported tradingWithdrawable = 0).
    // Closing half reduces hold by 1,000 and pays fee 4.50 -> true withdrawable after is 495.50 (NOT 995.50!).
    const btc = mkt('BTC-PERP', '10000', {
      tickSize: '0.1',
      lotSize: '0.001',
      maxLeverage: 10,
      tiers: SINGLE_TIER(10),
      crossWithdrawalFloorRate: '0.1',
    });
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '1500' },
      tradingWithdrawable: '0',
      positions: [pos('BTC-PERP', 'long', '2', '10000', { leverage: 10 })], // ntl=20,000, hold=2,000
      markets: [btc],
    });
    const res = assessDraftImpact(a, {
      symbol: 'BTC-PERP',
      side: 'short',
      size: '1',
      kind: 'market',
      leverage: 1, // partial close keeps existing 10x leverage!
      marginMode: 'cross',
      assumeFilled: true,
    });
    expect(res.withdrawableBefore).toBe('0');
    expect(res.withdrawableAfter).toBe('495.5');
    expect(res.status).toBe('safe');
  });

  it('keeps bills covered when safeOutsideCash alone covers them even if tradingWithdrawable is unknown', () => {
    const a = acct({
      tradingWithdrawable: null,
      safeOutsideCash: '5000',
      cashReserve: '1000',
      bills: [
        { id: 'rent', name: 'Rent', amount: '3000', dueDays: 3 },
        { id: 'tax', name: 'Tax', amount: '2000', dueDays: 10 },
      ],
    });
    const res = assessDraftImpact(a, {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    });
    // Rent ($3k + $1k reserve = $4k <= $5k outside) is guaranteed covered; Tax ($6k total > $5k) is honestly unknown.
    expect(res.bills[0]).toMatchObject({ id: 'rent', statusBefore: 'covered', statusAfter: 'covered', uncertain: false });
    expect(res.bills[1]).toMatchObject({ id: 'tax', statusBefore: 'unknown', statusAfter: 'unknown', uncertain: true });
    expect(res.status).toBe('unknown');
  });

  it('reports honest unknown for portfolio_margin, missing tiers, and thin books without guessing', () => {
    const pm = acct({
      mode: 'portfolio_margin',
      positions: [pos('ETH-PERP', 'long', '5', '3000')],
      markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC }), mkt('ETH-PERP', '3000')],
    });
    const rPm = assessDraftImpact(pm, {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    });
    expect(rPm.status).toBe('unknown');
    expect(rPm.smallestCut.is).toBe('unknown');

    const thin = acct({
      markets: [
        mkt('BTC-PERP', '90000', {
          tiers: TWO_TIER_BTC,
          book: { bids: [{ price: '89999', size: '0.2' }], asks: [{ price: '90001', size: '0.2' }] },
        }),
      ],
    });
    const rThin = assessDraftImpact(thin, {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    });
    expect(rThin.status).toBe('unknown');
    expect(rThin.unknownReasons.some((w) => /depth/i.test(w))).toBe(true);
  });

  it('simulates simultaneous multi-market crash with reliable stops vs ignored limit stops and funding carry', () => {
    const btc = mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC, hourlyFundingRate: '0.0001' });
    const eth = mkt('ETH-PERP', '3000', { tiers: SINGLE_TIER(20), hourlyFundingRate: '0.0001' });
    const limitStop: ImpactOrder = {
      id: 'lim-stp',
      symbol: 'ETH-PERP',
      side: 'sell',
      kind: 'stop',
      remaining: '10',
      price: '2800',
      triggerPrice: '2800',
      reduceOnly: true,
      reliability: 'exchange_limit', // unreliable! must NOT save ETH in crash
      lockedMargin: '0',
    };
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '15000' },
      tradingWithdrawable: '10000',
      positions: [pos('ETH-PERP', 'long', '10', '3000')],
      orders: [limitStop],
      markets: [btc, eth],
      bills: [{ id: 'rent', name: 'Rent', amount: '2000', dueDays: 5 }],
    });
    const scen: CrashScenario = {
      prices: { 'BTC-PERP': '72000', 'ETH-PERP': '2400' },
      horizonDays: 5,
      includeCarry: true,
    };
    // ETH loses $6k in crash (limitStop ignored -> survives alone with $9k eq > MM).
    // Adding 0.6 BTC loses $10.8k in crash -> pool dies in crash, liquidating ETH and zeroing Rent cash!
    const res = assessDraftImpact(
      a,
      { symbol: 'BTC-PERP', side: 'long', size: '0.6', kind: 'market', leverage: 10, marginMode: 'cross', assumeFilled: true },
      scen,
    );
    expect(res.status).toBe('danger');
    expect(res.tradesInDanger[0]?.reasons).toContain('liquidated_in_crash');
    expect(res.billsInDanger[0]?.beforeLiquidation).toBe(false);
    expect(res.smallestCut.is).toBe('cut');
    const cut = res.smallestCut.maxSafeSize!;
    expect(
      assessDraftImpact(
        a,
        { symbol: 'BTC-PERP', side: 'long', size: cut, kind: 'market', leverage: 10, marginMode: 'cross', assumeFilled: true },
        scen,
      ).status,
    ).toBe('safe');
  });

  it('evaluates 50 open positions + smallest safe cut well under 50ms per keystroke', () => {
    const markets: ImpactMarket[] = [mkt('BTC-PERP', '90000', { maxLeverage: 40, tiers: TWO_TIER_BTC })];
    const positions: ImpactPosition[] = [];
    const orders: ImpactOrder[] = [];
    for (let i = 1; i <= 50; i += 1) {
      const sym = `ALT${i}-PERP`;
      markets.push(mkt(sym, '100', { tickSize: '0.01', lotSize: '0.1' }));
      positions.push(pos(sym, i % 3 === 0 ? 'short' : 'long', '10', '100'));
      if (i <= 10) {
        orders.push({
          id: `stp-${i}`,
          symbol: sym,
          side: i % 3 === 0 ? 'buy' : 'sell',
          kind: 'stop',
          remaining: '10',
          price: i % 3 === 0 ? '112' : '88',
          triggerPrice: i % 3 === 0 ? '112' : '88',
          reduceOnly: true,
          reliability: 'exchange_market',
          lockedMargin: '0',
        });
      }
    }
    const bills: ImpactBill[] = [
      { id: 'rent', name: 'Rent on the 1st', amount: '3500', dueDays: 5 },
      { id: 'tax', name: 'Quarterly tax', amount: '4000', dueDays: 20 },
    ];
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '15000' },
      tradingWithdrawable: '10000',
      safeOutsideCash: '1000',
      positions,
      orders,
      markets,
      bills,
    });
    // Warm up JIT once, then measure 10 simulated typing keystrokes
    assessDraftImpact(a, {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.5',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    });
    let worstMs = 0;
    for (let k = 1; k <= 10; k += 1) {
      const { result: res, ms } = fastestOf5(() =>
        assessDraftImpact(a, {
          symbol: 'BTC-PERP',
          side: 'long',
          size: (0.2 * k).toFixed(3),
          kind: 'market',
          leverage: 10,
          marginMode: 'cross',
          assumeFilled: true,
        }),
      );
      if (ms > worstMs) worstMs = ms;
      expect(res.otherTrades).toHaveLength(50);
    }
    expect(worstMs).toBeLessThan(50);
  });

  it('keeps existing isolated position leverage when a resting isolated limit adds during a crash', () => {
    // Existing 2x isolated long BTC-PERP; drafting a 10x resting isolated buy limit that fills during a crash
    // must draw margin at the existing 2x leverage (50% = $33,316.25), liquidating the $18,690 shared USDC pool!
    const btc = mkt('BTC-PERP', '63099', { tickSize: '0.1', lotSize: '0.001', maxLeverage: 40, tiers: TWO_TIER_BTC });
    const eth = mkt('ETH-PERP', '3000', { tickSize: '0.1', lotSize: '0.01', maxLeverage: 20, tiers: SINGLE_TIER(20) });
    const a = acct({
      mode: 'unified',
      poolCrossEquity: { 'shared:USDC': '18690' },
      tradingWithdrawable: '9356',
      positions: [
        pos('BTC-PERP', 'long', '0.251', '63099', { marginMode: 'isolated', leverage: 2, isolatedEquity: '13462' }),
        pos('ETH-PERP', 'long', '5', '3000', { marginMode: 'cross', leverage: 10 }),
      ],
      markets: [btc, eth],
    });
    const scen: CrashScenario = {
      prices: { 'BTC-PERP': '59944', 'ETH-PERP': '3000' },
      horizonDays: 3,
      includeCarry: false,
    };
    const res = assessDraftImpact(
      a,
      {
        symbol: 'BTC-PERP',
        side: 'long',
        size: '1.1',
        kind: 'limit',
        limitPrice: '60575',
        leverage: 10,
        marginMode: 'isolated',
        assumeFilled: false,
      },
      scen,
    );
    expect(res.status).toBe('danger');
    expect(res.tradesInDanger).toHaveLength(1);
    expect(res.tradesInDanger[0]?.symbol).toBe('ETH-PERP');
    expect(res.tradesInDanger[0]?.reasons).toContain('liquidated_in_crash');
  });

  it('evaluates exact stop trigger price on liquidation boundary without tau-truncation drift', () => {
    // Isolated long 244.6 @ 25.4 with isolatedEquity 1739.5952 and 10% MMR has exact liquidation at 20.32.
    // A stop at 20.32 during a drop to 13.97 (tau = 4/9) must liquidate at 20.32 rather than surviving by 1e-18.
    const coin = mkt('ALT-PERP', '25.4', { tickSize: '0.01', lotSize: '0.1', maxLeverage: 5, tiers: SINGLE_TIER(5) });
    const stop: ImpactOrder = {
      id: 'stp-alt',
      symbol: 'ALT-PERP',
      side: 'sell',
      kind: 'stop',
      remaining: '244.6',
      price: '20.32',
      triggerPrice: '20.32',
      reduceOnly: true,
      reliability: 'exchange_market',
      lockedMargin: '0',
    };
    const a = acct({
      mode: 'unified',
      poolCrossEquity: { 'shared:USDC': '50000' },
      tradingWithdrawable: '40000',
      positions: [pos('ALT-PERP', 'long', '244.6', '25.4', { marginMode: 'isolated', leverage: 5, isolatedEquity: '1739.5952' })],
      orders: [stop],
      markets: [mkt('BTC-PERP', '90000', { maxLeverage: 40, tiers: TWO_TIER_BTC }), coin],
    });
    const res = assessDraftImpact(
      a,
      { symbol: 'BTC-PERP', side: 'long', size: '0.01', kind: 'market', leverage: 10, marginMode: 'cross', assumeFilled: true },
      { prices: { 'BTC-PERP': '90000', 'ALT-PERP': '13.97' }, horizonDays: 1, includeCarry: false },
    );
    expect(res.otherTrades[0]?.preExisting).toContain('stop_invalidated');
    expect(res.otherTrades[0]?.preExisting).toContain('liquidated_in_crash');
  });

  it('treats a non-reduceOnly opposite resting limit on an isolated position as reducing first, never draining shared USDC', () => {
    const coin = mkt('ALT-PERP', '1.33', { tickSize: '0.001', lotSize: '0.1', maxLeverage: 5, tiers: SINGLE_TIER(5) });
    const lim: ImpactOrder = {
      id: 'lim-reduce',
      symbol: 'ALT-PERP',
      side: 'sell',
      kind: 'limit',
      remaining: '1000',
      price: '1.5',
      triggerPrice: null,
      reduceOnly: false,
      reliability: 'exchange_market',
      lockedMargin: '0',
    };
    const a = acct({
      mode: 'unified',
      poolCrossEquity: { 'shared:USDC': '20000' },
      tradingWithdrawable: '20000',
      positions: [pos('ALT-PERP', 'long', '2000', '1.33', { marginMode: 'isolated', leverage: 3, isolatedEquity: '1000' })],
      orders: [lim],
      markets: [mkt('BTC-PERP', '90000', { maxLeverage: 40, tiers: TWO_TIER_BTC }), coin],
      bills: [{ id: 'rent', name: 'Rent', amount: '19900', dueDays: 3 }],
    });
    const res = assessDraftImpact(
      a,
      { symbol: 'BTC-PERP', side: 'long', size: '0', kind: 'market', leverage: 10, marginMode: 'cross', assumeFilled: true },
      { prices: { 'BTC-PERP': '90000', 'ALT-PERP': '2.0' }, horizonDays: 3, includeCarry: false },
    );
    // Selling 1000 of 2000 isolated long closes half (opens = 0) -> shared USDC stays 20,000, Rent $19,900 stays covered!
    expect(res.bills[0]).toMatchObject({ availableBefore: '20000', statusBefore: 'covered', statusAfter: 'covered' });
  });

  it('flags immediate self-liquidation at t=0 and computes exact smallest safe cut even with no other trades or bills', () => {
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '20000' },
      tradingWithdrawable: '20000',
    });
    const draft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '20',
      kind: 'market',
      leverage: 40,
      marginMode: 'cross',
      assumeFilled: true,
    };
    const res = assessDraftImpact(a, draft);
    expect(res.status).toBe('danger');
    expect(res.otherTrades).toHaveLength(0);
    expect(res.tradesInDanger).toHaveLength(1);
    expect(res.tradesInDanger[0]).toMatchObject({ symbol: 'BTC-PERP', reasons: ['liquidated_now'], putInDanger: true });
    expect(res.smallestCut.is).toBe('cut');
    const safe = res.smallestCut.maxSafeSize!;
    expect(assessDraftImpact(a, { ...draft, size: safe }).status).toBe('safe');
    const oneMore = formatDec(parseDec(safe)! + parseDec('0.001')!);
    expect(assessDraftImpact(a, { ...draft, size: oneMore }).status).toBe('danger');
  });

  it('accounts for conservative live funding carry on 45-day bills without requiring a crash scenario', () => {
    const a = acct({
      poolCrossEquity: { 'shared:USDC': '20000' },
      tradingWithdrawable: '20000',
      bills: [{ id: 'd45', name: 'Day-45 bill', amount: '10500', dueDays: 45 }],
    });
    const longDraft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      kind: 'market',
      leverage: 20,
      marginMode: 'cross',
      assumeFilled: true,
    };
    const liveRes = assessDraftImpact(a, longDraft);
    const flatRes = assessDraftImpact(a, longDraft, { prices: {}, horizonDays: 45, includeCarry: true });
    expect(liveRes.status).toBe('danger');
    expect(liveRes.bills[0]?.availableAfter).toBe('9744.5');
    expect(liveRes.bills[0]?.availableAfter).toBe(flatRes.bills[0]?.availableAfter);
    expect(liveRes.smallestCut.maxSafeSize).toBe(flatRes.smallestCut.maxSafeSize);

    // Receiving positive funding on a short must NEVER credit speculative future funding income in live mode
    const shortRes = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '20000' },
        tradingWithdrawable: '20000',
        bills: [{ id: 'd45', name: 'Day-45 bill', amount: '11500', dueDays: 45 }],
      }),
      { ...longDraft, side: 'short' },
    );
    expect(shortRes.status).toBe('danger');
    expect(shortRes.bills[0]?.availableAfter).toBe('10959.5');
  });

  it('uses existing leverage on immediate isolated adds and honors openOrdersMarginHold', () => {
    // Existing 2x isolated long + 10x draft must draw 2x IM ($5,000 + $4.50 fee = $5,004.50), leaving $4,995.50 (NOT $8,995.50!)
    const isoAdd = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '10000' },
        tradingWithdrawable: '10000',
        positions: [pos('BTC-PERP', 'long', '0.1', '10000', { marginMode: 'isolated', leverage: 2, isolatedEquity: '500' })],
        markets: [mkt('BTC-PERP', '10000', { tiers: SINGLE_TIER(20) })],
        bills: [{ id: 'b', name: 'Bill', amount: '6000', dueDays: 0 }],
      }),
      { symbol: 'BTC-PERP', side: 'long', size: '1', kind: 'market', leverage: 10, marginMode: 'isolated', assumeFilled: true },
    );
    expect(isoAdd.withdrawableAfter).toBe('4995.5');
    expect(isoAdd.status).toBe('danger');

    // Aggregate openOrdersMarginHold of $600 with lockedMargin: null prevents overstating freed cash on partial close
    const holdRes = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '1500' },
        tradingWithdrawable: '0',
        openOrdersMarginHold: '600',
        positions: [pos('BTC-PERP', 'long', '2', '10000', { leverage: 10 })],
        markets: [mkt('BTC-PERP', '10000', { tiers: SINGLE_TIER(10) })],
      }),
      { symbol: 'BTC-PERP', side: 'short', size: '1', kind: 'market', leverage: 1, marginMode: 'cross', assumeFilled: true },
    );
    expect(holdRes.withdrawableAfter).toBe('0');
  });

  it('releases resting order hold on crash fill and charges taker fees on crash stops', () => {
    // Resting 0.5 BTC @ 85,000 (10x) fills in crash to 80,000 -> releases $4,250 resting lock -> $13,493.625 available!
    const restRes = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '20000' },
        tradingWithdrawable: '20000',
        bills: [{ id: 'x', name: 'Rent', amount: '11000', dueDays: 3 }],
      }),
      {
        symbol: 'BTC-PERP',
        side: 'long',
        size: '0.5',
        kind: 'limit',
        limitPrice: '85000',
        leverage: 10,
        marginMode: 'cross',
        assumeFilled: false,
      },
      { prices: { 'BTC-PERP': '80000' }, horizonDays: 3 },
    );
    expect(restRes.status).toBe('safe');
    expect(restRes.bills[0]?.availableAfter).toBe('13493.625');

    // Market stop on 33 ETH @ 2700 charges $40.095 taker fee -> $9,959.905 available, breaching a $10,000 bill!
    const stopRes = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '20000' },
        tradingWithdrawable: '10000',
        positions: [pos('ETH-PERP', 'long', '33', '3000')],
        orders: [
          {
            id: 's',
            symbol: 'ETH-PERP',
            side: 'sell',
            kind: 'stop',
            remaining: '33',
            price: '2700',
            triggerPrice: '2700',
            reduceOnly: true,
            reliability: 'exchange_market',
            lockedMargin: '0',
          },
        ],
        markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC, maxLeverage: 40 }), mkt('ETH-PERP', '3000')],
        bills: [{ id: 'x', name: 'Rent', amount: '10000', dueDays: 3 }],
      }),
      { symbol: 'BTC-PERP', side: 'long', size: '0', kind: 'market', leverage: 10, marginMode: 'cross', assumeFilled: true },
      { prices: { 'ETH-PERP': '2000' }, horizonDays: 3 },
    );
    expect(stopRes.bills[0]?.availableBefore).toBe('9959.905');
    expect(stopRes.bills[0]?.statusBefore).toBe('breached');
  });

  it('never silently drops unreadable inputs, overdue bills, empty books, bad leverage, or hides known danger behind unknown', () => {
    const baseDraft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    };

    // Unreadable bill amount -> unknown
    expect(assessDraftImpact(acct({ bills: [{ id: 'x', name: 'Rent', amount: '2,500', dueDays: 3 }] }), baseDraft).status).toBe('unknown');

    // Overdue bill -> checked at day 0 (danger, not dropped)
    const overdue = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '20000' },
        tradingWithdrawable: '20000',
        bills: [{ id: 'x', name: 'Rent', amount: '19000', dueDays: -2 }],
      }),
      { ...baseDraft, size: '1' },
    );
    expect(overdue.status).toBe('danger');
    expect(overdue.billsInDanger[0]?.dueDays).toBe(-2);

    // Blank position size -> unknown
    expect(
      assessDraftImpact(
        acct({
          positions: [pos('ETH-PERP', 'long', '', '3000')],
          markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC }), mkt('ETH-PERP', '3000')],
        }),
        baseDraft,
      ).status,
    ).toBe('unknown');

    // Blank crossWithdrawalFloorRate -> unknown
    expect(
      assessDraftImpact(
        acct({
          markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC, crossWithdrawalFloorRate: '' })],
          bills: [{ id: 'x', name: 'Rent', amount: '12000', dueDays: 3 }],
        }),
        { ...baseDraft, size: '1' },
      ).status,
    ).toBe('unknown');

    // Empty book side on market order -> unknown (does not fall back to mark)
    expect(
      assessDraftImpact(acct({ markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC, book: { bids: [], asks: [] } })] }), baseDraft)
        .status,
    ).toBe('unknown');

    // Missing tiers or missing cross pool equity with no other trades -> unknown
    expect(assessDraftImpact(acct({ markets: [mkt('BTC-PERP', '90000', { tiers: null })] }), baseDraft).status).toBe('unknown');
    expect(assessDraftImpact(acct({ poolCrossEquity: { 'shared:USDC': null } }), baseDraft).status).toBe('unknown');

    // Invalid leverage (NaN, 2.5, 0) never throws -> unknown; trailing decimal '1.' parses cleanly -> safe
    expect(assessDraftImpact(acct(), { ...baseDraft, leverage: Number.NaN }).status).toBe('unknown');
    expect(assessDraftImpact(acct(), { ...baseDraft, leverage: 2.5 }).status).toBe('unknown');
    expect(assessDraftImpact(acct(), { ...baseDraft, leverage: 0 }).status).toBe('unknown');
    expect(assessDraftImpact(acct(), { ...baseDraft, size: '1.' }).status).toBe('safe');

    // Known danger + unrelated unknown bill -> status stays 'danger' (never masked), smallestCut stays 'unknown'
    const mixed = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '5500' },
        tradingWithdrawable: null,
        safeOutsideCash: null,
        positions: [pos('ETH-PERP', 'long', '10', '3000')],
        markets: [mkt('BTC-PERP', '90000', { tiers: TWO_TIER_BTC }), mkt('ETH-PERP', '3000')],
        bills: [{ id: 'x', name: 'Rent', amount: '100', dueDays: 3 }],
      }),
      { ...baseDraft, size: '5' },
    );
    expect(mixed.status).toBe('danger');
    expect(mixed.tradesInDanger.some((t) => t.symbol === 'ETH-PERP' && t.reasons.includes('liquidated_now'))).toBe(true);
    expect(mixed.smallestCut.is).toBe('unknown');

    // Full size liquidates pool at t=0 (proving wAfter=0 with zero unknowns), while smaller sizes need unknown funding -> smallestCut stays 'unknown', never 'skip_order'
    const poolDeadSmallUnknown = assessDraftImpact(
      acct({
        poolCrossEquity: { 'shared:USDC': '5500' },
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        positions: [pos('ETH-PERP', 'long', '10', '3000')],
        markets: [
          mkt('BTC-PERP', '90000', {
            tiers: [
              { lowerBound: '0', maxLeverage: 25, maintenanceRate: '0.02', maintenanceDeduction: '0' },
              { lowerBound: '50000', maxLeverage: 5, maintenanceRate: '0.1', maintenanceDeduction: '3100' },
            ],
            hourlyFundingRate: null,
          }),
          mkt('ETH-PERP', '3000', { hourlyFundingRate: null }),
        ],
        bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '2000', dueDays: 3 }],
      }),
      { ...baseDraft, size: '1.2' },
    );
    expect(poolDeadSmallUnknown.status).toBe('danger');
    expect(poolDeadSmallUnknown.smallestCut.is).toBe('unknown');
  });

  it('finds non-monotone safe cuts above 1,000 lots and evaluates 50-position crash + draft.stop under 50ms', () => {
    // Non-monotone > 1,000 lots (1,200 lots):
    //   0.005 BTC is safe (bill $348 covered), 0.5 BTC is UNSAFE (target closes at 10010 after 1% fee -> bill drops to $254.95),
    //   1.0 BTC is SAFE (excess 0.5 rides crash to 15000, bill rises to $1,954.95, ETH liq 2123.1 < 2130 stop),
    //   1.2 BTC is UNSAFE (ETH liq 2137.5 crosses 2130 stop!).
    // Pure binary search would miss the 1.0 BTC safe region and return ~0.010; downward coarse sweep finds exact max >= 1.0!
    const nonMonoAcc = acct({
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: '3500',
      positions: [pos('ETH-PERP', 'long', '5', '3000', { leverage: 10 })],
      orders: [
        {
          id: 'tp',
          symbol: 'BTC-PERP',
          side: 'sell',
          kind: 'target',
          remaining: '0.5',
          price: '10010',
          triggerPrice: '10010',
          reduceOnly: true,
          reliability: 'exchange_market',
          lockedMargin: '0',
        },
        {
          id: 'eth-stp',
          symbol: 'ETH-PERP',
          side: 'sell',
          kind: 'stop',
          remaining: '5',
          price: '2130',
          triggerPrice: '2130',
          reduceOnly: true,
          reliability: 'exchange_market',
          lockedMargin: '0',
        },
      ],
      markets: [
        mkt('BTC-PERP', '10000', { maxLeverage: 20, tiers: SINGLE_TIER(20), takerFeeRate: '0.01', hourlyFundingRate: '0' }),
        mkt('ETH-PERP', '3000', { lotSize: '0.01', maxLeverage: 20, tiers: SINGLE_TIER(20), hourlyFundingRate: '0' }),
      ],
      bills: [{ id: 'r', name: 'Rent', amount: '348', dueDays: 1 }],
    });
    const nonMonoScen: CrashScenario = { prices: { 'BTC-PERP': '15000', 'ETH-PERP': '2300' }, horizonDays: 1, includeCarry: false };
    const nonMonoDraft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1.2',
      kind: 'market',
      leverage: 20,
      marginMode: 'cross',
      assumeFilled: true,
    };
    expect(assessDraftImpact(nonMonoAcc, { ...nonMonoDraft, size: '0.005' }, nonMonoScen).status).toBe('safe');
    expect(assessDraftImpact(nonMonoAcc, { ...nonMonoDraft, size: '0.5' }, nonMonoScen).status).toBe('danger');
    expect(assessDraftImpact(nonMonoAcc, { ...nonMonoDraft, size: '1' }, nonMonoScen).status).toBe('safe');
    const nonMonoRes = assessDraftImpact(nonMonoAcc, nonMonoDraft, nonMonoScen);
    expect(nonMonoRes.status).toBe('danger');
    expect(nonMonoRes.smallestCut.is).toBe('cut');
    const safeCut = nonMonoRes.smallestCut.maxSafeSize!;
    expect(Number(safeCut)).toBeGreaterThanOrEqual(1);
    expect(assessDraftImpact(nonMonoAcc, { ...nonMonoDraft, size: safeCut }, nonMonoScen).status).toBe('safe');
    const oneMoreLot = formatDec(parseDec(safeCut)! + parseDec('0.001')!);
    expect(assessDraftImpact(nonMonoAcc, { ...nonMonoDraft, size: oneMoreLot }, nonMonoScen).status).toBe('danger');

    // 50 positions + 10 triggered stops + 1,000-lot opposing hedge + triggered draft.stop under 50ms warm!
    const markets: ImpactMarket[] = [mkt('BTC-PERP', '90000', { maxLeverage: 40, tiers: TWO_TIER_BTC })];
    const positions: ImpactPosition[] = [pos('BTC-PERP', 'short', '0.5', '90000', { leverage: 10 })];
    const orders: ImpactOrder[] = [];
    const prices: Record<string, string> = { 'BTC-PERP': '75000' };
    for (let i = 1; i <= 50; i += 1) {
      const sym = `ALT${i}-PERP`;
      markets.push(mkt(sym, '100', { tickSize: '0.01', lotSize: '0.1' }));
      positions.push(pos(sym, 'long', '10', '100'));
      prices[sym] = '70';
      if (i <= 10) {
        orders.push({
          id: `st-${i}`,
          symbol: sym,
          side: 'sell',
          kind: 'stop',
          remaining: '10',
          price: '88',
          triggerPrice: '88',
          reduceOnly: true,
          reliability: 'exchange_market',
          lockedMargin: '0',
        });
      }
    }
    const perfAcc = acct({
      poolCrossEquity: { 'shared:USDC': '28000' },
      tradingWithdrawable: '15000',
      positions,
      orders,
      markets,
      bills: [{ id: 'r', name: 'Rent', amount: '9500', dueDays: 3 }],
    });
    const perfDraft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      stop: '85000',
      assumeFilled: true,
    };
    const perfScen: CrashScenario = { prices, horizonDays: 3, includeCarry: true };
    // Warm up JIT once, then measure
    assessDraftImpact(perfAcc, perfDraft, perfScen);
    const { result: perfRes, ms: elapsed } = fastestOf5(() => assessDraftImpact(perfAcc, perfDraft, perfScen));
    expect(perfRes.status).toBe('danger');
    expect(perfRes.smallestCut.is).toBe('cut');
    expect(elapsed).toBeLessThan(50);
  });

  it('proves trading cash is 0 for bills when the USDC pool dies in a crash even if tradingWithdrawable is null', () => {
    const account = acct({
      mode: 'unified',
      poolCrossEquity: { 'shared:USDC': '5000' },
      tradingWithdrawable: null,
      safeOutsideCash: '0',
      positions: [pos('ETH-PERP', 'long', '10', '2000', { leverage: 10 })],
      markets: [
        mkt('BTC-PERP', '90000', { maxLeverage: 20, tiers: SINGLE_TIER(20), hourlyFundingRate: '0' }),
        mkt('ETH-PERP', '2000', { lotSize: '0.01', maxLeverage: 20, tiers: SINGLE_TIER(20), hourlyFundingRate: '0' }),
      ],
      bills: [
        { id: 'rent', name: 'Rent', amount: '1000', dueDays: 0 },
        { id: 'tax', name: 'Tax', amount: '500', dueDays: 5 },
      ],
    });
    const draft: ImpactDraft = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.2',
      kind: 'market',
      leverage: 10,
      marginMode: 'cross',
      assumeFilled: true,
    };
    const scenario: CrashScenario = {
      prices: { 'ETH-PERP': '1700', 'BTC-PERP': '75000' },
      horizonDays: 5,
      includeCarry: true,
    };
    const res = assessDraftImpact(account, draft, scenario);
    expect(res.status).toBe('danger');
    expect(res.bills.every((b) => b.availableAfter === '0' && b.statusAfter === 'breached' && !b.uncertain)).toBe(true);
    expect(res.unknownReasons).toEqual([]);
  });
});
