import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';
import { exitResultAt, type ExitBasis } from './ticket-exits';
import { ticketSummary } from './ticket-summary';

const known = <T>(value: T) => ({ known: true, value }) as const;
type Tiered = Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'>;

const TWO_TIERS: Tiered = {
  maxLeverageBps: 400_000,
  makerFeeBps: known('1.5'),
  takerFeeBps: known('4.5'),
  maintenanceMarginRate: known('0.0125'),
  marginTiers: known([
    { fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' },
    { fromNotional: '150000000', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '1875000' },
  ]),
};
const BOOK = { bestBid: '59990', bestAsk: '60000' };
const x = (times: number) => ({ leverageBps: times * 10_000, marginMode: 'isolated' }) as const;

const order = (side: 'buy' | 'sell', size: string, price: string, times: number, fillAt?: string) =>
  ticketSummary({
    market: TWO_TIERS,
    side,
    type: 'market',
    book: BOOK,
    size,
    entry: price,
    ...(fillAt ? { fillAt } : {}),
    position: x(times),
    held: undefined,
    reduceOnly: false,
    builderFeeBps: '1',
  })!;

const equityAt = (side: 'buy' | 'sell', size: string, entry: string, margin: string, fee: string, at: string) => {
  const moved = (parseAmount(at) - parseAmount(entry)) * (side === 'buy' ? 1n : -1n);
  return parseAmount(margin) - parseAmount(fee) + (moved * parseAmount(size)) / parseAmount('1');
};
const owedAt = (size: string, at: string) => {
  const notional = (parseAmount(size) * parseAmount(at)) / parseAmount('1');
  const first = (notional * parseAmount('0.0125')) / parseAmount('1');
  const second = (notional * parseAmount('0.025')) / parseAmount('1') - parseAmount('1875000');
  return first > second ? first : second;
};

describe('the ticket works out what the venue will', () => {
  // Catches: a liquidation price that uses the wrong tier's rate or deduction near a tier edge; types can't see it and no other test holds
  // the ticket's figure to the venue's own rule: liquidated once margin and result fall to the maintenance owed at that price.
  it.each([
    ['buy', '0.001', 10],
    ['sell', '0.001', 10],
    ['buy', '2499.99', 20],
    ['buy', '2500', 20],
    ['buy', '2500.01', 20],
    ['sell', '2499.99', 20],
    ['sell', '2500', 20],
    ['sell', '2500.01', 20],
    ['buy', '9000', 20],
    ['sell', '9000', 20],
    ['buy', '1', 1],
    ['sell', '1', 40],
  ] as const)('%s %s at %sx is liquidated where its equity meets the maintenance owed, to a cent', (side, size, times) => {
    const s = order(side, size, '60000', times);
    const at = s.liquidation ?? '0';
    if (s.liquidationGap === 'none') {
      expect(equityAt(side, size, '60000', s.margin!, s.fee!, '0.01') > owedAt(size, '0.01')).toBe(true);
      return;
    }
    const cent = parseAmount('0.01');
    const safer = formatAmount(parseAmount(at) + (side === 'buy' ? cent : -cent));
    const worse = formatAmount(parseAmount(at) - (side === 'buy' ? cent : -cent));
    expect(equityAt(side, size, '60000', s.margin!, s.fee!, safer) > owedAt(size, safer), `safe at ${safer}`).toBe(true);
    expect(equityAt(side, size, '60000', s.margin!, s.fee!, worse) < owedAt(size, worse), `gone at ${worse}`).toBe(true);
  });

  // Catches: a market short costed at its worst price, under what the venue takes as margin (size x mark / leverage), so the ticket says it
  // fits and the venue refuses it.
  it('costs a market short at the bid it sells into, not at its lower worst price', () => {
    const s = order('sell', '1', '59990', 10, '59990');
    expect(s.value).toBe('59990');
    expect(s.margin).toBe('5999');
  });
});

const basis = (side: 'buy' | 'sell', change: Partial<ExitBasis> = {}): ExitBasis => ({
  side,
  entry: '60000',
  size: '0.5',
  entryFeeBps: '5.5',
  exitFeeBps: '5.5',
  stepAt: (price) => priceStepOf({ tickSize: '0.1', priceSignificantFigures: 5 }, price),
  ...change,
});

describe('what an exit makes at its price', () => {
  // Catches: a stop whose loss leaves out a fee, takes both at the entry's price, or has its sign turned round for a short.
  it('is the move less the fee in and the fee out, for a long and a short', () => {
    // 60,000 × 0.5 × 5.5 bps in is 16.5; out at 57,000 it is 15.675, and at 63,000 it is 17.325
    expect(exitResultAt('57000', basis('buy'))).toEqual({ money: '-1532.175', afterFees: true, movePercent: '-5' });
    expect(exitResultAt('63000', basis('sell'))).toEqual({ money: '-1533.825', afterFees: true, movePercent: '-5' });
    expect(exitResultAt('57000', basis('sell'))).toEqual({ money: '1467.825', afterFees: true, movePercent: '5' });
  });

  // Catches: a result called after fees while a fee isn't known, or a sum of money made up where there is no size.
  it('says whether the fees are counted, and names no money without a size', () => {
    expect(exitResultAt('57000', basis('buy', { exitFeeBps: null }))).toEqual({ money: '-1500', afterFees: false, movePercent: '-5' });
    expect(exitResultAt('57000', basis('buy', { size: '' }))).toEqual({ money: null, afterFees: false, movePercent: '-5' });
  });
});
