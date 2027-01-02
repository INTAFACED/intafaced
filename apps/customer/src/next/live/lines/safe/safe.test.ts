import { describe, expect, it } from 'vitest';
import type { Bill, Dec, Holding, Trade, Who } from '../../../plug.ts';
import type { Gap, Move, Place, Way } from '../../../plug/money.ts';
import { safeShortWords } from '../../../base/safe-short.ts';
import { cell } from '../../cell.ts';
import { derive } from '../../store.ts';
import type { Scope } from '../../kept.ts';
import type { Have } from '../../money/have.ts';
import { buildImpactAccount } from '../../risk/impact-adapter.ts';
import { isValidLine } from '../index.ts';
import {
  assessSafeStatus,
  assessSafeWin,
  checkSafeMove,
  computeMaxSafeWithdrawal,
  computeSafeOutsideCash,
  createSafeMoneyPart,
  createSafeMoneyStore,
  formatUsd,
  parseSafeAmount,
  resolveSafeTarget,
  SAFE_DIP_AFTER_LOSS_HOLD_MS,
  SAFE_DIP_HOLD_MS,
  SAFE_NORMAL_HOLD_MS,
  safeLine,
  safeStartLine,
  safeWinLine,
  SCALE,
  type SafeAccountFacts,
  type SafeMarketFact,
  type SafePositionFact,
} from './index.ts';

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);

const BTC_MARKET: SafeMarketFact = {
  symbol: 'BTC-PERP',
  kind: 'perp',
  dex: '',
  collateralAsset: 'USDC',
  mark: '90000',
  tickSize: '1',
  tiers: [{ lowerBound: '0', maxLeverage: 40, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
  takerFeeRate: '0.00045',
  makerFeeRate: '0.00015',
  hourlyFundingRate: '0',
};

const SOL_MARKET: SafeMarketFact = {
  symbol: 'SOL-PERP',
  kind: 'perp',
  dex: '',
  collateralAsset: 'USDC',
  mark: '150',
  tickSize: '0.01',
  tiers: [{ lowerBound: '0', maxLeverage: 20, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
  takerFeeRate: '0.00045',
  makerFeeRate: '0.00015',
  hourlyFundingRate: '0',
};

const HIP3_MARKET: SafeMarketFact = {
  symbol: 'xyz:NVDA-PERP',
  kind: 'perp',
  dex: 'xyz',
  collateralAsset: 'USDC',
  mark: '140',
  tickSize: '0.01',
  tiers: [{ lowerBound: '0', maxLeverage: 10, maintenanceRate: '0.05', maintenanceDeduction: '0' }],
  takerFeeRate: '0.00045',
  makerFeeRate: '0.00015',
  hourlyFundingRate: '0.0001',
};

function place(where: Place['where'], value: Dec, mayLeave: Dec = value, more: Partial<Place> = {}): Place {
  return {
    where,
    name: where === 'trading' ? 'Trading' : where === 'wallet' ? 'Your wallet' : 'Spending',
    keptBy: where === 'wallet' ? 'Only you' : 'Hyperliquid',
    address: '0xme',
    value,
    mayLeave,
    stuck: [],
    read: 'known',
    at: NOW,
    ...more,
  };
}

function holding(where: Holding['where'], asset: string, amount: Dec, value: Dec | null = amount, more: Partial<Holding> = {}): Holding {
  return {
    asset,
    name: asset,
    amount,
    price: value === null ? null : '1',
    value,
    change24h: '0',
    where,
    ...more,
  };
}

function baseFacts(over: Partial<SafeAccountFacts> = {}): SafeAccountFacts {
  return {
    now: NOW,
    signedIn: true,
    mode: 'test',
    explicitTarget: null,
    bills: [],
    haveFresh: true,
    copied: false,
    places: [place('trading', '5000'), place('wallet', '0')],
    holdings: [holding('trading', 'USDC', '5000')],
    gaps: [],
    accountMode: 'standard',
    tradingStays: false,
    tradingWithdrawable: '5000',
    inTradingValue: '5000',
    mainCrossPoolEquity: '5000',
    positions: [],
    orders: [],
    markets: [BTC_MARKET, SOL_MARKET, HIP3_MARKET],
    withdrawWay: { to: 'wallet', fee: '1', least: '1.01', most: '5000', off: false },
    recentTrades: [],
    winHandledAt: null,
    lastWithdrawalToSafeAt: null,
    moveDraft: null,
    ...over,
  };
}

function fakeScope(initial: string | null): Scope & { set(next: string | null): void } {
  let cur = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => cur,
    watch(onChange) {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
    set(next) {
      cur = next;
      for (const fn of listeners) fn();
    },
  };
}

describe('SAFE MONEY — Pillar 1: at the start & unified with upcoming bills', () => {
  it('stays completely silent when no safe money is set, and while account balances are still loading', () => {
    // Unset with money in trading -> silent on Home/Desk/Phone/ASK (Money pane offers the input).
    expect(safeStartLine(baseFacts())).toBeNull();
    // Unset while account balances are still loading -> MUST stay silent (never "Your safe money can't be checked right now.").
    expect(safeStartLine(baseFacts({ haveFresh: false, places: null, holdings: null, gaps: null }))).toBeNull();
    expect(assessSafeStatus(baseFacts({ haveFresh: false, places: null, holdings: null, gaps: null })).unknownReason).toBeNull();
    // Even with a target set, stay silent while balances are still loading.
    expect(safeStartLine(baseFacts({ explicitTarget: '2500', haveFresh: false, places: null, holdings: null, gaps: null }))).toBeNull();
  });

  it('stays quiet when unset and the account has zero balance everywhere', () => {
    const line = safeStartLine(
      baseFacts({
        places: [place('trading', '0'), place('wallet', '0')],
        holdings: [],
        tradingWithdrawable: '0',
        inTradingValue: '0',
      }),
    );
    expect(line).toBeNull();
  });

  it('pre-fills safe money from upcoming bills and unifies explicit figure + bills as max(explicit, billsSum)', () => {
    const bills: readonly Bill[] = [
      { id: 'rent', name: 'Rent', amount: '2000', dueAt: NOW + 4 * 86_400_000, dueDays: 4 },
      { id: 'power', name: 'Power', amount: '300.50', dueAt: NOW + 10 * 86_400_000, dueDays: 10 },
      { id: 'paid', name: 'Insurance', amount: '400', dueAt: NOW + 8 * 86_400_000, dueDays: 8, locked: true },
    ];
    // Unset explicit figure -> pre-filled from unlocked bills ($2,300.50).
    // A pot of $500 beside a bill: an order that would take either of them is warned about.
    const billsAlone = resolveSafeTarget('500', bills, NOW).billsTotal!;
    expect(resolveSafeTarget('500', bills, NOW, [{ amount: '500' }])).toMatchObject({
      effectiveTarget: billsAlone + 500n * 10n ** 18n,
      extraCushion: 500n * 10n ** 18n,
    });
    const fromBills = resolveSafeTarget(null, bills, NOW);
    expect(fromBills.status).toBe('known');
    expect(fromBills.effectiveTarget).toBe(23005n * 10n ** 17n);
    expect(fromBills.suggestedFromBills).toBe(23005n * 10n ** 17n);
    expect(fromBills.extraCushion).toBe(0n);

    // Explicit figure higher than bills -> unified target = explicit ($3,000), extraCushion = $699.50.
    const withCushion = resolveSafeTarget('3000', bills, NOW);
    expect(withCushion.effectiveTarget).toBe(3000n * SCALE);
    expect(withCushion.extraCushion).toBe(6995n * 10n ** 17n);

    // Explicit figure lower than bills -> bills still protected, effective = $2,300.50.
    const belowBills = resolveSafeTarget('1000', bills, NOW);
    expect(belowBills.effectiveTarget).toBe(23005n * 10n ** 17n);
    expect(belowBills.extraCushion).toBe(0n);

    // Explicit figure with ZERO bills works directly.
    const noBills = resolveSafeTarget('2500', [], NOW);
    expect(noBills.effectiveTarget).toBe(2500n * SCALE);
    expect(noBills.billsTotal).toBe(0n);
    expect(noBills.extraCushion).toBe(2500n * SCALE);
  });

  it('reports honest unknown when a saved bill is corrupted rather than silently dropping it', () => {
    const corrupt: readonly Bill[] = [{ id: 'bad', name: 'Rent', amount: 'not-a-num', dueDays: 5 }];
    const line = safeStartLine(baseFacts({ bills: corrupt }));
    expect(line).not.toBeNull();
    expect(line?.unread).toBe(true);
    expect(line?.button).toBeNull();
    expect(isValidLine(line!, NOW)).toBe(true);
  });
});

describe('SAFE MONEY — Pillar 2: honest safe accounting across account modes', () => {
  it('NEVER counts trading money, exchange spot, unified balance, volatile coins, spoofed USDC, or in-transit cash as safe', () => {
    const res = computeSafeOutsideCash(
      true,
      false,
      [
        place('trading', '25000', '20000'),
        place('wallet', '4500', '4500'),
        place('spending', '500', '300'), // $200 partner hold -> only $300 usable!
      ],
      [
        holding('trading', 'USDC', '25000', '25000'),
        holding('wallet', 'USDC', '1200', '1200'),
        holding('wallet', 'ETH', '1', '3300'), // volatile -> NOT safe!
        holding('wallet', 'Other USDC', '100000', null), // spoofed -> NOT safe!
        holding('wallet', 'USDC', '800', '800', { onItsWay: true }), // in transit -> NOT safe yet!
        holding('spending', 'USDC', '500', '500'),
      ],
      [],
    );
    expect(res.status).toBe('known');
    // Only wallet settled USDC ($1,200) + spending usable USDC (min($500, $300) = $300) = $1,500!
    expect(res.amount).toBe(1500n * SCALE);
    expect(res.inTransitToSafe).toBe(800n * SCALE);
  });

  it('reports honest shortfall and fee-exact move offer on standard and unified accounts', () => {
    // Unified single-balance account: $1,500 outside, $2,500 safe target -> $1,000 short; $1 fee -> offers moving $1,001 so $1,000 arrives.
    const facts = baseFacts({
      accountMode: 'unified',
      explicitTarget: '2500',
      places: [place('trading', '5000'), place('wallet', '1500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '1500')],
    });
    const status = assessSafeStatus(facts);
    expect(status.singleBalanceExchange).toBe(true);
    expect(status.outsideSafe).toBe('1500');
    expect(status.shortfall).toBe('1000');
    expect(status.covered).toBe(false);
    expect(status.moveOffer).toEqual({
      amount: '1001',
      fee: '1',
      arrives: '1000',
      draft: { do: 'move', asset: 'USDC', amount: '1001', from: 'trading', to: 'wallet' },
      coversAll: true,
    });

    const line = safeStartLine(facts);
    expect(line).not.toBeNull();
    expect(isValidLine(line!, NOW)).toBe(true);
    expect(line?.words).toBe('$1,000 of your safe money is still in trading. Move it out?');
    expect(line?.button).toBe('Move $1,001');
    expect(line?.press).toEqual({ do: 'move', asset: 'USDC', amount: '1001', from: 'trading', to: 'wallet' });

    // Catches: a rent that somebody entered, told as an amount they had chosen to keep safe.
    const rent = [{ id: 'rent', name: 'Rent', amount: '2500', dueAt: NOW + 4 * 86_400_000, dueDays: 4 }];
    const said = (over: Partial<SafeAccountFacts>) => safeStartLine({ ...facts, bills: rent, ...over })?.words;
    const allInTrading = { places: [place('trading', '5000'), place('wallet', '0')], holdings: [holding('trading', 'USDC', '5000')] };
    expect(said({ explicitTarget: null, ...allInTrading })).toBe('The $2,500 for your bills is still in trading. Move it out?');
    expect(said({ explicitTarget: null })).toBe('$1,000 for your bills is still in trading. Move it out?');
    // They chose less than the bills come to, so the figure is the bills' one.
    expect(said({ explicitTarget: '2000' })).toBe('$1,000 for your bills is still in trading. Move it out?');
    expect(said({ explicitTarget: '2500' })).toBe('$1,000 of your safe money is still in trading. Move it out?');
    expect(safeShortWords(assessSafeStatus({ ...facts, explicitTarget: null, bills: rent }), false)).toBe(
      'Money outside trading is $1,000 short for your bills',
    );
    const toTrading = { do: 'move', asset: 'USDC', amount: '500', from: 'wallet', to: 'trading' } as const;
    expect(checkSafeMove({ ...facts, explicitTarget: null, bills: rent }, toTrading).line?.words).toBe(
      'Your bills need this $500. Move it to trading anyway?',
    );

    // All $8,000 still in trading with a small unliquidatable SOL cross long + normal positive Hyperliquid funding + stop:
    const solLong: SafePositionFact = {
      symbol: 'SOL-PERP',
      side: 'long',
      size: '2', // $300 notional vs $9,325 equity -> unliquidatable even after moving $8,001
      markPrice: '150',
      marginMode: 'cross',
      leverage: 5,
      margin: '60',
      unrealisedPnl: '0',
      liquidationPrice: { known: false, none: true },
    };
    const tester5 = baseFacts({
      accountMode: 'unified',
      explicitTarget: '8000',
      tradingWithdrawable: '9000',
      mainCrossPoolEquity: '9325',
      inTradingValue: '9325',
      places: [place('trading', '9325'), place('wallet', '0')],
      holdings: [holding('trading', 'USDC', '9325'), holding('wallet', 'USDC', '0')],
      positions: [solLong],
      orders: [
        {
          id: 'stop-1',
          symbol: 'SOL-PERP',
          side: 'sell',
          kind: 'stop',
          remaining: '2',
          price: '140',
          reduceOnly: true,
          lockedMargin: null,
        },
      ],
      markets: [BTC_MARKET, { ...SOL_MARKET, hourlyFundingRate: '0.0000125' }],
      withdrawWay: { to: 'wallet', fee: '1', least: '2', most: '9000', off: false },
    });
    const tester5Line = safeStartLine(tester5);
    expect(tester5Line?.words).toBe('Your $8,000 safe money is still in trading. Move it out?');
    expect(tester5Line?.button).toBe('Move $8,001');
    expect(tester5Line?.press).toEqual({ do: 'move', asset: 'USDC', amount: '8001', from: 'trading', to: 'wallet' });

    // When a shortfall cannot be moved safely right now (e.g. leveraged cross short), stay silent rather than a buttonless dead end.
    const crossShort: SafePositionFact = {
      symbol: 'SOL-PERP',
      side: 'short',
      size: '10',
      markPrice: '150',
      marginMode: 'cross',
      leverage: 5,
      margin: '300',
      unrealisedPnl: '0',
      liquidationPrice: { known: true, value: '600' },
    };
    expect(safeStartLine({ ...tester5, positions: [crossShort] })).toBeNull();

    // Never claim the whole shortfall is "still in trading" when trading holds less than the shortfall or part is already in transit!
    const smallTrading = baseFacts({
      explicitTarget: '2500',
      tradingWithdrawable: '100',
      inTradingValue: '100',
      mainCrossPoolEquity: '100',
      places: [place('trading', '100'), place('wallet', '0')],
      holdings: [holding('trading', 'USDC', '100')],
      withdrawWay: { to: 'wallet', fee: '1', least: '2', most: '100', off: false },
    });
    const smallLine = safeStartLine(smallTrading);
    expect(smallLine?.words).toBe('Your safe money is $2,500 short. Move $100 out of trading?');
    expect(smallLine?.button).toBe('Move $100');

    const partialTransit = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '5000'), place('wallet', '1500')],
      holdings: [
        holding('trading', 'USDC', '5000'),
        holding('wallet', 'USDC', '1500'),
        holding('wallet', 'USDC', '600', '600', { onItsWay: true }),
      ],
    });
    const transitLine = safeStartLine(partialTransit);
    expect(transitLine?.words).toBe('$400 of your safe money is still short ($600 is on its way out). Move the rest out?');
    expect(transitLine?.button).toBe('Move $401');
  });

  it('stays silent on Home/Desk when a pending withdrawal in flight already covers the shortfall (status still records inTransit)', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '4000'), place('wallet', '1500')],
      holdings: [
        holding('trading', 'USDC', '4000'),
        holding('wallet', 'USDC', '1500'),
        holding('wallet', 'USDC', '1000', '1000', { onItsWay: true }),
      ],
    });
    const status = assessSafeStatus(facts);
    expect(status.outsideSafe).toBe('1500');
    expect(status.inTransitToSafe).toBe('1000');
    expect(status.covered).toBe(false);
    expect(status.moveOffer).toBeNull();

    expect(safeStartLine(facts)).toBeNull();
  });

  it('returns honest unknown (never 0) when outside wallet cannot be read or has a blocking gap', () => {
    const gap: Gap = {
      id: 'wallet-Arbitrum',
      where: 'wallet',
      words: 'Your wallet on Arbitrum couldn’t be read',
      asset: null,
      amount: null,
      since: NOW,
    };
    const line = safeStartLine(baseFacts({ explicitTarget: '2500', gaps: [gap] }));
    expect(line?.unread).toBe(true);
    expect(line?.button).toBeNull();
    expect(line?.words).toBe('The safe money outside trading is unknown right now.');
  });

  it('stays completely quiet once settled cash outside trading covers the safe-money figure', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '3000'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '3000'), holding('wallet', 'USDC', '2500')],
    });
    expect(assessSafeStatus(facts).covered).toBe(true);
    expect(safeStartLine(facts)).toBeNull();
  });
});

describe('SAFE MONEY — Pillar 3: after a loss / dipping into safe money', () => {
  it('warns calmly with "Leave it" first and 2.5s Hold when moving into trading dips below safe money (calm state)', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '500'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '500'), holding('wallet', 'USDC', '2500')],
      moveDraft: { do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' },
    });
    const check = checkSafeMove(facts, facts.moveDraft);
    expect(check.is).toBe('dip');
    expect(check.dipAmount).toBe('1000');
    expect(check.outsideBefore).toBe('2500');
    expect(check.outsideAfter).toBe('1500');
    expect(check.afterLoss).toBe(false);
    expect(check.holdMs).toBe(SAFE_DIP_HOLD_MS);
    expect(check.line).toMatchObject({
      moment: 'loss',
      words: 'You kept this $1,000 out of trading. Move it to trading anyway?',
      button: 'Cancel move',
      press: { open: 'dismiss' },
      stake: '1000',
    });
    expect(isValidLine(check.line!, NOW)).toBe(true);
  });

  it('slows Hold to 5s right after a losing trade (within 30 min) and computes exact partial dip', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '500'), place('wallet', '2800')],
      holdings: [holding('trading', 'USDC', '500'), holding('wallet', 'USDC', '2800')],
      recentTrades: [{ id: 't1', result: '-450', closedAt: NOW - 5 * 60_000 }],
      moveDraft: { do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' },
    });
    const check = checkSafeMove(facts, facts.moveDraft);
    expect(check.is).toBe('dip');
    expect(check.dipAmount).toBe('700');
    expect(check.outsideAfter).toBe('1800');
    expect(check.afterLoss).toBe(true);
    expect(check.holdMs).toBe(SAFE_DIP_AFTER_LOSS_HOLD_MS);
    expect(check.line?.words).toBe('You kept $700 of this $1,000 out of trading. Move it to trading anyway?');
    expect(check.line?.button).toBe('Cancel move');
  });

  it('NEVER warns, blocks, or slows withdrawals, sends to somebody, or deposits staying above safe money', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '3000'), place('wallet', '3500')],
      holdings: [holding('trading', 'USDC', '3000'), holding('wallet', 'USDC', '3500')],
      recentTrades: [{ id: 't1', result: '-900', closedAt: NOW - 60_000 }],
    });
    // Withdrawal: trading -> wallet (NEVER slowed!)
    expect(checkSafeMove(facts, { do: 'move', asset: 'USDC', amount: '1000', from: 'trading', to: 'wallet' })).toMatchObject({
      is: 'clear',
      holdMs: SAFE_NORMAL_HOLD_MS,
      line: null,
    });
    // Send rent to landlord: wallet -> 0xlandlord (NEVER slowed!)
    expect(checkSafeMove(facts, { do: 'send', asset: 'USDC', amount: '2500', from: 'wallet', to: '0xlandlord' })).toMatchObject({
      is: 'clear',
      holdMs: SAFE_NORMAL_HOLD_MS,
      line: null,
    });
    // Deposit excess above safe money ($3,500 - $1,000 = $2,500 >= $2,500): clear!
    expect(checkSafeMove(facts, { do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' })).toMatchObject({
      is: 'clear',
      holdMs: SAFE_NORMAL_HOLD_MS,
      line: null,
    });
    // Wallet <-> Spending stays outside trading: clear!
    expect(checkSafeMove(facts, { do: 'move', asset: 'USDC', amount: '2500', from: 'wallet', to: 'spending' })).toMatchObject({
      is: 'clear',
      holdMs: SAFE_NORMAL_HOLD_MS,
      line: null,
    });
  });
});

describe('SAFE MONEY — Pillar 4: after a win & forced-close preservation', () => {
  it('offers "You made $900. A third of it can stay safe." + [Move $300] when flat or only isolated positions are open', () => {
    const isoPos: SafePositionFact = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      markPrice: '90000',
      marginMode: 'isolated',
      leverage: 10,
      margin: '900',
      unrealisedPnl: '50',
      isolatedEquity: '950',
      liquidationPrice: { known: true, value: '81600' },
    };
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '5000'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
      positions: [isoPos],
      recentTrades: [{ id: 'w1', result: '900', closedAt: NOW - 10 * 60_000 }],
    });
    const win = assessSafeWin(facts);
    expect(win.is).toBe('offer');
    expect(win.moveAmount).toBe('300');
    expect(win.arrivesAmount).toBe('299');
    expect(win.line).toMatchObject({
      moment: 'win',
      words: 'Move $300 of your $900 profit from trading to your wallet?',
      button: 'Move $300',
      press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
      stake: '300',
    });
    expect(isValidLine(win.line!, NOW)).toBe(true);
  });

  it('rounds realized profit half-up to match Home/Desk/Trading while keeping the proposed move rounded down', () => {
    // 66.9365 rounds half-up to $66.94 (matching madeBy / money), whereas floor would give $66.93.
    const facts = baseFacts({
      explicitTarget: null,
      places: [place('trading', '5000'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
      recentTrades: [{ id: 'w-round', result: '66.9365', closedAt: NOW - 10 * 60_000 }],
    });
    const win = assessSafeWin(facts);
    expect(win.is).toBe('offer');
    expect(win.winAmount).toBe('66.9365');
    expect(win.moveAmount).toBe('22.31');
    expect(win.arrivesAmount).toBe('21.31');
    expect(win.line).toMatchObject({
      moment: 'win',
      words: 'Move $22.31 of your $66.94 profit from trading to your wallet?',
      button: 'Move $22.31',
      press: { do: 'move', asset: 'USDC', amount: '22.31', from: 'trading', to: 'wallet' },
      stake: '22.31',
    });
    expect(win.line && isValidLine(win.line, NOW)).toBe(true);

    // Even when netWin / 3 has a high fractional cent (66.959 / 3 = 22.319666...), the move stays floored at $22.31
    // while realized profit rounds half-up to $66.96.
    const flooredMove = assessSafeWin({
      ...facts,
      recentTrades: [{ id: 'w-floor-move', result: '66.959', closedAt: NOW - 10 * 60_000 }],
    });
    expect(flooredMove.is).toBe('offer');
    expect(flooredMove.moveAmount).toBe('22.31');
    expect(flooredMove.line).toMatchObject({
      words: 'Move $22.31 of your $66.96 profit from trading to your wallet?',
      button: 'Move $22.31',
      press: { do: 'move', asset: 'USDC', amount: '22.31', from: 'trading', to: 'wallet' },
    });

    // When capped by withdrawable balance (22.319), the move stays floored at $22.31 so it never exceeds what is available.
    const cappedMove = assessSafeWin({
      ...facts,
      tradingWithdrawable: '22.319',
      mainCrossPoolEquity: '22.319',
      inTradingValue: '22.319',
      places: [place('trading', '22.319'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '22.319'), holding('wallet', 'USDC', '2500')],
      withdrawWay: { to: 'wallet', fee: '1', least: '2', most: '22.319', off: false },
      recentTrades: [{ id: 'w-cap', result: '90', closedAt: NOW - 10 * 60_000 }],
    });
    expect(cappedMove.is).toBe('offer');
    expect(cappedMove.moveAmount).toBe('22.31');
    expect(cappedMove.line?.button).toBe('Move $22.31');
  });

  it('says NOTHING after a win when any cross position has a finite liquidation price, is a short, pays funding, or mode is portfolio_margin', () => {
    const crossLongWithLiq: SafePositionFact = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.2',
      markPrice: '90000',
      marginMode: 'cross',
      leverage: 10,
      margin: '1800',
      unrealisedPnl: '0',
      liquidationPrice: { known: true, value: '66000' },
    };
    const crossShort: SafePositionFact = {
      symbol: 'SOL-PERP',
      side: 'short',
      size: '10',
      markPrice: '150',
      marginMode: 'cross',
      leverage: 5,
      margin: '300',
      unrealisedPnl: '0',
      liquidationPrice: { known: true, value: '600' },
    };
    const baseWin = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '5000'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
      recentTrades: [{ id: 'w1', result: '900', closedAt: NOW - 60_000 }],
    });

    expect(safeWinLine({ ...baseWin, positions: [crossLongWithLiq] })).toBeNull();
    expect(safeWinLine({ ...baseWin, positions: [crossShort] })).toBeNull();
    expect(safeWinLine({ ...baseWin, accountMode: 'portfolio_margin' })).toBeNull();
    expect(safeWinLine({ ...baseWin, accountMode: null })).toBeNull();

    // Unliquidatable cross long (< 1x) with zero funding -> allowed ONLY up to excess above notional!
    const safeCrossLong: SafePositionFact = {
      symbol: 'SOL-PERP',
      side: 'long',
      size: '10', // notional = $1,500 vs pool equity $5,000 -> excess = $3,499.99
      markPrice: '150',
      marginMode: 'cross',
      leverage: 1,
      margin: '1500',
      unrealisedPnl: '0',
      liquidationPrice: { known: false, none: true },
    };
    expect(safeWinLine({ ...baseWin, positions: [safeCrossLong] })?.button).toBe('Move $300');

    // Same cross long with bounded normal positive funding (+0.00125%/hr) -> still provably unliquidatable across 90-day horizon!
    const normalFundingMarket: SafeMarketFact = { ...SOL_MARKET, hourlyFundingRate: '0.0000125' };
    expect(safeWinLine({ ...baseWin, positions: [safeCrossLong], markets: [BTC_MARKET, normalFundingMarket] })?.button).toBe('Move $300');

    // Cap MUST subtract the 90-day 2x-rally funding reserve when binding (never leave only $0.01 cushion for positive funding!).
    const bindingPool = baseFacts({
      accountMode: 'unified',
      explicitTarget: '10000',
      tradingWithdrawable: '9325',
      mainCrossPoolEquity: '9325',
      inTradingValue: '9325',
      places: [place('trading', '9325'), place('wallet', '0')],
      holdings: [holding('trading', 'USDC', '9325'), holding('wallet', 'USDC', '0')],
      positions: [{ ...safeCrossLong, size: '10', markPrice: '100', margin: '1000' }], // $1,000 notional
      markets: [BTC_MARKET, { ...SOL_MARKET, mark: '100', hourlyFundingRate: '0.0000125' }],
      withdrawWay: { to: 'wallet', fee: '1', least: '2', most: '9325', off: false },
    });
    // Reserve = $1,000 * 0.0000125 * 2160 * 2 = $54.00 -> max = 9325 - 1000 - 54 - 0.01 = 8270.99 (leaves $1,054.01, never $1,000.01!)
    const boundNormal = computeMaxSafeWithdrawal(bindingPool);
    expect(boundNormal.known).toBe(true);
    expect(boundNormal.max).toBe(827_099n * 10n ** 16n);
    const bindingStart = safeStartLine(bindingPool);
    expect(bindingStart?.button).toBe('Move $8,270.99');
    expect(bindingStart?.words).toBe('Your safe money is $10,000 short. Move $8,270.99 out of trading?');

    // Higher positive funding (0.0001/hr): reserves $1,000 * 0.0001 * 2160 * 2 = $432.00 -> max = 9325 - 1000 - 432 - 0.01 = 7892.99.
    const boundHigher = computeMaxSafeWithdrawal({
      ...bindingPool,
      markets: [BTC_MARKET, { ...SOL_MARKET, mark: '100', hourlyFundingRate: '0.0001' }],
    });
    expect(boundHigher.known).toBe(true);
    expect(boundHigher.max).toBe(789_299n * 10n ** 16n);

    // Same cross long, but extreme positive funding (>90-day 2x carry bound) -> says NOTHING!
    const extremeFundingMarket: SafeMarketFact = { ...SOL_MARKET, hourlyFundingRate: '0.00025' };
    expect(safeWinLine({ ...baseWin, positions: [safeCrossLong], markets: [BTC_MARKET, extremeFundingMarket] })).toBeNull();

    // Same account, flat positions, but resting non-reduce-only cross entry order -> says NOTHING!
    expect(
      safeWinLine({
        ...baseWin,
        orders: [
          {
            id: 'o1',
            symbol: 'BTC-PERP',
            side: 'buy',
            kind: 'limit',
            remaining: '0.5',
            price: '80000',
            reduceOnly: false,
            lockedMargin: '4000',
          },
        ],
      }),
    ).toBeNull();
  });

  it('allows withdrawing on standard mode when only a separate HIP-3 DEX cross position is open, but blocks it in unified mode', () => {
    const hip3Cross: SafePositionFact = {
      symbol: 'xyz:NVDA-PERP',
      side: 'long',
      size: '10',
      markPrice: '140',
      marginMode: 'cross',
      leverage: 5,
      margin: '280',
      unrealisedPnl: '0',
      liquidationPrice: { known: true, value: '100' },
    };
    const std = computeMaxSafeWithdrawal(baseFacts({ accountMode: 'standard', positions: [hip3Cross] }));
    expect(std.known).toBe(true);
    expect(std.max).toBe(5000n * SCALE);

    const uni = computeMaxSafeWithdrawal(baseFacts({ accountMode: 'unified', positions: [hip3Cross] }));
    expect(uni.known).toBe(true);
    expect(uni.max).toBe(0n);
  });

  it('orders loss > start > win cleanly and enforces 3-ignore silence', () => {
    const facts = baseFacts({
      explicitTarget: '2500',
      places: [place('trading', '5000'), place('wallet', '1500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '1500')],
      recentTrades: [{ id: 'w1', result: '900', closedAt: NOW - 60_000 }],
      moveDraft: { do: 'move', asset: 'USDC', amount: '500', from: 'wallet', to: 'trading' },
    });
    // Loss dip beats start shortfall and win!
    expect(safeLine(facts)?.moment).toBe('loss');
    // Without deposit draft, start shortfall beats win!
    expect(safeLine({ ...facts, moveDraft: null })?.moment).toBe('start');
    // Once shortfall is covered, win speaks!
    const covered = {
      ...facts,
      moveDraft: null,
      places: [place('trading', '5000'), place('wallet', '2500')],
      holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
    };
    expect(safeLine(covered)?.moment).toBe('win');
  });
});

describe('SAFE MONEY — store isolation & parsing', () => {
  it('isolates safe-money target per account scope, parses grouped amounts, and silences after 3 dismissals', () => {
    expect(parseSafeAmount('$2,500.50')).toBe(25005n * 10n ** 17n);
    expect(parseSafeAmount('0')).toBe(0n);
    expect(parseSafeAmount('-100')).toBeNull();
    expect(parseSafeAmount('1$2')).toBeNull();
    expect(formatUsd(123456n * 10n ** 16n, 'floor')).toBe('$1,234.56');
    expect(formatUsd(4n * 10n ** 15n, 'ceil')).toBe('$0.01');
    expect(formatUsd(669_365n * 10n ** 14n, 'floor')).toBe('$66.93');
    expect(formatUsd(669_365n * 10n ** 14n, 'half-up')).toBe('$66.94');
    expect(formatUsd(66_935n * 10n ** 15n, 'half-up')).toBe('$66.94');
    expect(formatUsd(669_349n * 10n ** 14n, 'half-up')).toBe('$66.93');
    expect(formatUsd(66_995n * 10n ** 15n, 'half-up')).toBe('$67');

    const scope = fakeScope('user-a:0xaaa:hl:own');
    const store = createSafeMoneyStore(scope);
    expect(store.read()).toMatchObject({ is: 'known', value: { target: null } });

    expect(store.setTarget('2,500', NOW)).toBe(true);
    expect(store.read()).toMatchObject({ is: 'known', value: { target: '2500', updatedAt: NOW } });
    expect(store.setTarget('-50', NOW)).toBe(false);

    // Account switch never leaks previous account's safe money!
    scope.set('user-b:0xbbb:hl:own');
    expect(store.read()).toMatchObject({ is: 'known', value: { target: null } });

    // Signed-out scope ignores writes!
    scope.set(null);
    expect(store.setTarget('9999', NOW)).toBe(false);
    expect(store.read()).toMatchObject({ is: 'known', value: { target: null } });
  });

  it('bridges live stores cleanly through createSafeMoneyPart (including amount:"all", and silence)', () => {
    const scope = fakeScope('user-live:0xabc:hl:own');
    const store = createSafeMoneyStore(scope);
    const who = cell<Who>({ is: 'known', value: { as: 'person', name: null, blocked: null }, at: NOW });
    const bills = cell<readonly Bill[]>({ is: 'known', value: [], at: NOW });
    const have = cell<Have>({
      is: 'known',
      value: {
        places: [place('trading', '5000'), place('wallet', '2500')],
        holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
        everything: '7500',
        gaps: [],
        flying: [],
        copied: false,
      },
      at: NOW,
    });
    const ways = cell<readonly Way[]>({
      is: 'known',
      value: [
        {
          id: 'hl-to-wallet',
          from: 'trading',
          to: 'wallet',
          asset: 'USDC',
          fee: '1',
          feeWords: '1 USDC to Hyperliquid',
          takes: 60,
          needs: ['signature'],
          legs: 1,
          least: '1.01',
          most: '5000',
          off: null,
          dangers: [],
        },
      ],
      at: NOW,
    });
    const moves = cell<readonly Move[]>({ is: 'known', value: [], at: NOW });
    const leftLists = cell<null>({ is: 'known', value: null, at: NOW });
    const explained = cell<boolean | 'loading'>({ is: 'known', value: true, at: NOW });
    const trades = cell<readonly Trade[]>({
      is: 'known',
      value: [
        {
          id: 'win-1',
          market: 'BTC-PERP',
          side: 'long',
          size: '0.2',
          entry: '85000',
          exit: '89500',
          openedAt: NOW - 3_600_000,
          closedAt: NOW - 5 * 60_000,
          result: '900',
          ended: 'by hand',
        },
      ],
      at: NOW,
    });

    const rulesOfTrading = cell<null>({ is: 'known', value: null, at: NOW });
    const part = createSafeMoneyPart({
      tradingComing: (get) => get(rulesOfTrading).is === 'loading',
      mode: () => 'test',
      who,
      store,
      bills,
      have,
      risked: () => ({
        mode: 'standard',
        crossAvailable: '5000',
        positions: [],
        orders: [],
        protections: [],
        markets: [],
      }),
      venueMarkets: () => [],
      tradingWithdrawable: () => '5000',
      tradingStays: () => false,
      ways,
      moves,
      leftRead: derive((get) => get(leftLists).is === 'known'),
      explained: derive((get) => {
        const now = get(explained);
        return now.is === 'known' && now.value;
      }),
      trades,
      platformFeeBps: () => '0',
      moneyPreview: (d) => ({ amount: d.amount === 'all' ? '2500' : d.amount }),
      now: () => NOW,
    });

    // While account balances are loading -> stay completely silent (even if a target or win exists).
    have.set({ is: 'loading' });
    expect(part.line.read()).toMatchObject({ is: 'known', value: null });

    // Restore loaded balances; with target unset, safeStartLine stays quiet so the post-win line can speak cleanly (or silence with no win).
    have.set({
      is: 'known',
      value: {
        everything: '7500',
        places: [place('trading', '5000'), place('wallet', '2500')],
        holdings: [holding('trading', 'USDC', '5000'), holding('wallet', 'USDC', '2500')],
        gaps: [],
        flying: [],
        copied: false,
      },
      at: NOW,
    });
    // Catches: a wallet of $3,676.51 on Home and another cent in "has left the exchange", because safe money rounds it once more (#22952).
    const before = have.read() as { value: Have };
    const own = {
      places: [place('trading', '1000.004'), place('wallet', '3676.504')],
      holdings: [holding('trading', 'USDC', '1000.004'), holding('wallet', 'USDC', '3676.504')],
    };
    have.set({ is: 'known', value: { ...before.value, ...own }, at: NOW });
    expect(part.status.read()).toMatchObject({ value: { outsideSafe: '3676.504', outsideCents: '3676.51' } });
    have.set({ is: 'known', value: before.value, at: NOW });
    const firstLine = part.line.read();
    expect(firstLine.is === 'known' && firstLine.value?.moment).toBe('win');

    // Catches: profit from before the last withdrawal told as new while nobody has read yet what left trading.
    const [won] = 'value' in trades.read() ? (trades.read() as { value: readonly Trade[] }).value : [];
    const earlier: Trade = { ...won!, id: 'win-0', result: '600', closedAt: NOW - 20 * 60_000 };
    const words = () => {
      const now = part.line.read();
      return now.is === 'known' ? (now.value?.words ?? null) : null;
    };
    moves.set({ is: 'loading' });
    trades.set({ is: 'known', value: [won!, earlier], at: NOW });
    expect(words()).toBeNull();
    const left: Partial<Move> = { from: { where: 'trading' }, to: { where: 'wallet' }, state: 'arrived', startedAt: NOW - 10 * 60_000 };
    moves.set({ is: 'known', value: [left as Move], at: NOW });
    expect(words()).toBe('Move $300 of your $900 profit from trading to your wallet?');
    // Catches: profit that was taken out offered again because the exchange's list of withdrawals failed, which leaves `moves` read but empty (#19651).
    moves.set({ is: 'known', value: [], at: NOW });
    leftLists.set({ is: 'unknown', why: 'No answer.' });
    expect(words()).toBeNull();
    leftLists.set({ is: 'known', value: null, at: NOW });
    // Catches: "Move $501 of your $1,504 profit" where only $902 of it was made after money left that the exchange's list of withdrawals doesn't show.
    trades.set({
      is: 'known',
      value: [
        { ...won!, result: '902' },
        { ...earlier, result: '602' },
      ],
      at: NOW,
    });
    expect(words()).toBe('Move $501.33 of your $1,504 profit from trading to your wallet?');
    explained.set({ is: 'known', value: false, at: NOW });
    expect([words(), part.line.read().is]).toEqual([null, 'known']);
    // Catches: what stands under it on Home jumping when the offer comes a moment later, because nobody said that one may follow (#19678).
    explained.set({ is: 'known', value: 'loading', at: NOW });
    expect(part.line.read()).toEqual({ is: 'loading' });
    explained.set({ is: 'known', value: true, at: NOW });
    trades.set({ is: 'known', value: [won!], at: NOW });

    // Set safe money to $2,500 -> fully covered by $2,500 in wallet -> win offer appears!
    expect(part.setTarget('2500')).toBe(true);
    const statusKnown = part.status.read();
    expect(statusKnown.is === 'known' && statusKnown.value.covered).toBe(true);
    const winLine = part.line.read();
    expect(winLine.is === 'known' && winLine.value?.moment).toBe('win');
    expect(winLine.is === 'known' && winLine.value?.words).toBe('Move $300 of your $900 profit from trading to your wallet?');

    // Checking move with amount:'all' from wallet to trading detects $2,500 dip with "Cancel move" first!
    const allCheck = part.checkMove({ do: 'move', asset: 'USDC', amount: 'all', from: 'wallet', to: 'trading' });
    expect(allCheck.is).toBe('dip');
    expect(allCheck.dipAmount).toBe('2500');
    expect(allCheck.line?.button).toBe('Cancel move');
    expect(allCheck.holdMs).toBe(SAFE_DIP_HOLD_MS);

    // Dismissing win 3 times silences it.
    if (winLine.is === 'known' && winLine.value) {
      part.dismiss(winLine.value);
      part.dismiss(winLine.value);
      part.dismiss(winLine.value);
    }
    const silenced = part.line.read();
    expect(silenced.is === 'known' && silenced.value).toBeNull();

    // Mark win handled also suppresses even on fresh silence.
    part.markWinHandled(NOW);
    expect(part.setting.read()).toMatchObject({ is: 'known', value: { winHandledAt: NOW } });

    // Catches: silence about safe money that lies in trading, only because what tells it was still being read.
    const said = () => {
      const [status, line] = [part.status.read(), part.line.read()];
      return [status.is === 'known' && status.value.coming === true, line.is === 'known' && line.value !== null];
    };
    expect(said()).toEqual([false, false]);
    const waysNow = ways.read();
    have.set({ is: 'loading' });
    expect(said()).toEqual([true, false]);
    have.set({
      is: 'known',
      value: {
        everything: '7500',
        places: [place('trading', '7500'), place('wallet', '0')],
        holdings: [holding('trading', 'USDC', '7500')],
        gaps: [],
        flying: [],
        copied: false,
      },
      at: NOW,
    });
    ways.set({ is: 'loading' });
    expect(said()).toEqual([true, false]);
    ways.set({ is: 'known', value: [], at: NOW });
    rulesOfTrading.set({ is: 'loading' });
    expect(said()).toEqual([true, false]);
    // Everything has answered and nothing can be moved: that is no waiting any more.
    rulesOfTrading.set({ is: 'known', value: null, at: NOW });
    expect(said()).toEqual([false, false]);
    ways.set(waysNow);
    expect(said()).toEqual([false, true]);
  });

  it('unifies safe-money target and upcoming bills inside buildImpactAccount (one calculation)', () => {
    const hurtAccount = {
      mode: 'standard' as const,
      crossAvailable: '5000',
      positions: [],
      orders: [],
      protections: [],
      markets: [],
    };
    // Case 1: safe money set to $2,500 with NO bills -> adds virtual safe-money protection row.
    const standalone = buildImpactAccount({
      account: hurtAccount,
      venueMarkets: [],
      tradingWithdrawable: '5000',
      safeOutsideCash: '0',
      bills: [],
      safeMoneyTarget: '2500',
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: NOW,
    });
    expect(standalone.cashReserve).toBe('0');
    expect(standalone.bills).toEqual([{ id: 'safe-money', name: 'safe money', amount: '2500', dueDays: 0 }]);

    // Case 2: Rent ($2,000) + safe money target ($2,500) -> $500 cashReserve on top of Rent (one calculation).
    const withBill = buildImpactAccount({
      account: hurtAccount,
      venueMarkets: [],
      tradingWithdrawable: '5000',
      safeOutsideCash: '0',
      bills: [{ id: 'rent', name: 'Rent', amount: '2000', dueAt: NOW + 4 * 86_400_000, dueDays: 4 }],
      safeMoneyTarget: '2500',
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: NOW,
    });
    expect(withBill.cashReserve).toBe('500');
    expect(withBill.bills).toHaveLength(1);
    expect(withBill.bills[0]?.name).toBe('Rent');

    // Case 3: off by default (safeMoneyTarget omitted/null) -> unchanged behavior.
    const off = buildImpactAccount({
      account: hurtAccount,
      venueMarkets: [],
      tradingWithdrawable: '5000',
      safeOutsideCash: '0',
      bills: [],
      safeMoneyTarget: null,
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: NOW,
    });
    expect(off.cashReserve).toBe('0');
    expect(off.bills).toEqual([]);
  });
});
