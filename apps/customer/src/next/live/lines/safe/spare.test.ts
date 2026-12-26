import { describe, expect, it, vi } from 'vitest';
import type { Place } from '../../../plug/money.ts';
import { assessSafeStatus } from './engine.ts';
import { spareOffer } from './spare.ts';
import type { SafeAccountFacts, SafePositionFact } from './types.ts';

/** 180 SOL at 220 on $9,944 that the account shares: what we saw on the beta, where "Am I safe?" said no and had nothing to press. */
const sol = (more: Partial<SafePositionFact> = {}): SafePositionFact => ({
  symbol: 'SOL-PERP',
  side: 'long',
  size: '180',
  markPrice: '220',
  marginMode: 'cross',
  leverage: 20,
  margin: '1980',
  unrealisedPnl: '0',
  liquidationPrice: { known: true, value: '168.9' },
  ...more,
});
const place = (where: Place['where'], value: string, mayLeave: string): Place => ({
  where,
  name: where,
  keptBy: '',
  address: '0xme',
  value,
  mayLeave,
  stuck: [],
  read: 'known',
  at: 0,
});
const facts = (more: Partial<SafeAccountFacts> = {}): SafeAccountFacts => ({
  now: Date.UTC(2026, 11, 26, 12),
  signedIn: true,
  mode: 'test',
  explicitTarget: '9950',
  bills: [],
  haveFresh: true,
  copied: false,
  places: [place('trading', '9944', '5984'), place('wallet', '0', '0')],
  holdings: [],
  gaps: [],
  accountMode: 'unified',
  tradingStays: false,
  tradingWithdrawable: '5984',
  inTradingValue: '9944',
  mainCrossPoolEquity: '9944',
  positions: [sol()],
  orders: [],
  markets: [
    {
      symbol: 'SOL-PERP',
      kind: 'perp',
      dex: '',
      collateralAsset: 'USDC',
      mark: '220',
      tickSize: '0.01',
      tiers: [{ lowerBound: '0', maxLeverage: 20, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
      takerFeeRate: '0.00045',
      makerFeeRate: '0.00015',
      hourlyFundingRate: '0',
    },
  ],
  withdrawWay: { to: 'wallet', fee: '1', least: '1.01', most: '5984', off: false },
  recentTrades: [],
  winHandledAt: null,
  lastWithdrawalToSafeAt: null,
  ...more,
});
const yes = () => true;

// Catches: an offer that empties the money behind a trade, that asks for more than may leave, or that opens another review than it names.
describe('what can still leave for safe money', () => {
  it('offers a part that keeps each forced close away, where Money itself offers nothing', () => {
    expect(assessSafeStatus(facts())).toMatchObject({ shortfall: '9950', moveOffer: null });
    // (9,944 − 990 − out) ÷ (180 × 0.975) from 220 is twelve hundredths away at $4,321, and two figures of that are 4,300.
    expect(spareOffer(facts(), yes)).toEqual({
      amount: '4300',
      fee: '1',
      arrives: '4299',
      draft: { do: 'move', asset: 'USDC', amount: '4300', from: 'trading', to: 'wallet' },
      coversAll: false,
    });
    // The amount stands still while the price moves a little.
    expect(spareOffer(facts({ mainCrossPoolEquity: '9940', tradingWithdrawable: '5980' }), yes)?.amount).toBe('4300');
  });

  it('offers exactly what is missing and the fee where all of it can leave', () => {
    expect(spareOffer(facts({ explicitTarget: '2500.005' }), yes)).toMatchObject({
      amount: '2501.01',
      arrives: '2500.01',
      coversAll: true,
    });
  });

  it('goes no further than the check of the open trades', () => {
    const holds = vi.fn((out: string) => Number(out) <= 1_234.5);
    expect(spareOffer(facts(), holds)?.amount).toBe('1200');
    expect(spareOffer(facts(), () => false)).toBeNull();
    // Catches: "Move $10" beside $8,251 that are missing, seen on the beta after the first part had left.
    expect(spareOffer(facts(), (out) => Number(out) <= 10.5)).toBeNull();
    expect(spareOffer(facts(), (out) => Number(out) <= 520)?.amount).toBe('510');
  });

  it('offers nothing where nobody can tell, nothing is missing or nothing may leave', () => {
    const nothing: Partial<SafeAccountFacts>[] = [
      { explicitTarget: '0' },
      { tradingWithdrawable: '0' },
      { tradingWithdrawable: '1' },
      { tradingWithdrawable: null },
      { mainCrossPoolEquity: null },
      { positions: null },
      { positions: [sol({ size: '?' })] },
      { markets: [] },
      { withdrawWay: null },
      { withdrawWay: { to: 'wallet', fee: null, least: null, most: null, off: false } },
      { withdrawWay: { to: 'wallet', fee: '1', least: null, most: null, off: true } },
      { mode: 'watching' },
      { tradingStays: true },
      { accountMode: 'portfolio_margin' },
      { mainCrossPoolEquity: '5000' },
    ];
    for (const more of nothing) expect(spareOffer(facts(more), yes), JSON.stringify(more)).toBeNull();
  });

  it('leaves a short room as well', () => {
    const short = facts({ positions: [sol({ side: 'short', liquidationPrice: { known: true, value: '268.5' } })] });
    // (9,944 − 990 − out) ÷ (180 × 1.025): twelve hundredths away at $4,083.
    expect(spareOffer(short, yes)?.amount).toBe('4000');
  });
});
