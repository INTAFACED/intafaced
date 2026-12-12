import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { feeDrawn, ratePercent, ticketSummary } from './ticket-summary';

const MARKET: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'> = {
  maxLeverageBps: 200_000,
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  maintenanceMarginRate: { known: false },
  marginTiers: { known: true, value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' }] },
};
const base = {
  market: MARKET,
  side: 'buy' as const,
  type: 'market' as const,
  book: null,
  size: '10',
  entry: '100',
  builderFeeBps: '0.5',
  held: undefined,
  reduceOnly: false,
};

describe('ticketSummary', () => {
  it('an isolated 5x long: value, margin, liquidation and one opening fee', () => {
    expect(ticketSummary({ ...base, position: { leverageBps: 50_000, marginMode: 'isolated' } })).toEqual({
      value: '1000',
      leverage: '5',
      margin: '200',
      liquidation: '82.5',
      liquidationMarginAlone: null,
      liquidationGap: null,
      fee: '0.5',
      feeRole: 'taker',
      venueFee: { bps: '4.5', amount: '0.45' },
      builderFee: { bps: '0.5', amount: '0.05' },
    });
  });

  it('a cross position: margin from its leverage; no account-wide liquidation (it rests on the whole account)', () => {
    const s = ticketSummary({ ...base, position: { leverageBps: 50_000, marginMode: 'cross' } });
    expect(s).toMatchObject({ margin: '200', liquidation: null });
  });

  it('J-derivatives-01 #6 (#14642): a cross long still gets a liquidation price, that of its own margin alone', () => {
    const s = ticketSummary({ ...base, position: { leverageBps: 50_000, marginMode: 'cross' } });
    expect(s).toMatchObject({ liquidation: null, liquidationMarginAlone: '82.5', liquidationGap: null });
  });

  it('#14642: no maintenance rate published: the gap is named, never a figure', () => {
    const market = { ...MARKET, marginTiers: { known: false } as const, maintenanceMarginRate: { known: false } as const };
    const s = ticketSummary({ ...base, market, position: { leverageBps: 50_000, marginMode: 'cross' } });
    expect(s).toMatchObject({ liquidation: null, liquidationMarginAlone: null, liquidationGap: 'not-published' });
  });

  it('no position yet: the leverage is not known, so neither margin nor liquidation is shown', () => {
    expect(ticketSummary({ ...base, position: undefined })).toEqual({
      value: '1000',
      leverage: null,
      margin: null,
      liquidation: null,
      liquidationMarginAlone: null,
      liquidationGap: 'leverage',
      fee: '0.5',
      feeRole: 'taker',
      venueFee: { bps: '4.5', amount: '0.45' },
      builderFee: { bps: '0.5', amount: '0.05' },
    });
  });

  it('a limit buy below the best ask rests: the maker rate, named as maker', () => {
    const book = { bestBid: '59990', bestAsk: '60010' };
    const s = ticketSummary({ ...base, type: 'limit', book, size: '0.002', entry: '40000', position: undefined });
    expect(s).toMatchObject({ value: '80', fee: '0.016', feeRole: 'maker' });
  });

  it('a limit buy at or through the best ask takes: the taker rate, named as taker', () => {
    const book = { bestBid: '99', bestAsk: '100' };
    expect(ticketSummary({ ...base, type: 'limit', book, position: undefined })).toMatchObject({ fee: '0.5', feeRole: 'taker' });
  });

  it('a limit sell above the best bid rests; at or below it takes', () => {
    const book = { bestBid: '100', bestAsk: '101' };
    expect(ticketSummary({ ...base, side: 'sell', type: 'limit', book, entry: '100.5', position: undefined })).toMatchObject({
      feeRole: 'maker',
    });
    expect(ticketSummary({ ...base, side: 'sell', type: 'limit', book, entry: '100', position: undefined })).toMatchObject({
      feeRole: 'taker',
    });
  });

  it('a limit with no opposite side on the book rests: maker', () => {
    const book = { bestBid: null, bestAsk: null };
    expect(ticketSummary({ ...base, type: 'limit', book, position: undefined })).toMatchObject({ fee: '0.2', feeRole: 'maker' });
  });

  it('a limit before the book is read: no role, so no fee until review, never a guessed rate', () => {
    expect(ticketSummary({ ...base, type: 'limit', book: null, position: undefined })).toMatchObject({ fee: null, feeRole: null });
  });

  it('a resting limit with no published maker rate: no fee, never the taker rate in its place', () => {
    const s = ticketSummary({
      ...base,
      market: { ...MARKET, makerFeeBps: { known: false } },
      type: 'limit',
      book: { bestBid: '99', bestAsk: '101' },
      position: undefined,
    });
    expect(s).toMatchObject({ fee: null, feeRole: 'maker' });
  });

  it('a limit price still being typed, or malformed, gives no role and no fee, never a broken ticket', () => {
    const book = { bestBid: '59990', bestAsk: '60010' };
    for (const entry of ['60000.', '1,5', 'abc']) {
      expect(ticketSummary({ ...base, type: 'limit', book, entry, position: undefined })).toBeNull();
    }
  });

  describe('an order against the position needs margin only for the part past it (#12979)', () => {
    const long = { leverageBps: 100_000, marginMode: 'cross' as const };
    const held = { side: 'long' as const, size: '0.5' };
    const sell = { ...base, side: 'sell' as const, entry: '60000', position: long, held };
    const fee = { ...MARKET, takerFeeBps: { known: true, value: '0.5' } } as const;
    it('selling a 0.5 long at 10x in full at 60,000: no margin, only the 3 fee', () => {
      expect(ticketSummary({ ...sell, market: fee, size: '0.5' })).toMatchObject({ value: '30000', margin: '0', fee: '3' });
    });
    it('half of it: no margin, its own 1.5 fee', () => {
      expect(ticketSummary({ ...sell, market: fee, size: '0.25' })).toMatchObject({ margin: '0', fee: '1.5' });
    });
    it('past it, to a 0.25 short: the margin of that 0.25 only, 1,500, and the whole 4.5 fee', () => {
      expect(ticketSummary({ ...sell, market: fee, size: '0.75' })).toMatchObject({ value: '45000', margin: '1500', fee: '4.5' });
    });
    it('a buy adds to the long: its whole margin', () => {
      expect(ticketSummary({ ...sell, market: fee, side: 'buy', size: '0.5' })).toMatchObject({ margin: '3000' });
    });
    it('reduce-only: none', () => {
      expect(ticketSummary({ ...sell, market: fee, size: '0.75', reduceOnly: true })).toMatchObject({ margin: '0' });
    });
  });

  it('#15534: the opening fee splits into the venue’s part and ours, at their own rates', () => {
    const s = ticketSummary({ ...base, size: '0.5', entry: '1453.1', position: undefined });
    expect(s).toMatchObject({
      fee: '0.363275',
      venueFee: { bps: '4.5', amount: '0.3269475' },
      builderFee: { bps: '0.5', amount: '0.0363275' },
    });
    expect(ticketSummary({ ...base, position: undefined, builderFeeBps: null })).toMatchObject({ builderFee: null });
    expect(ticketSummary({ ...base, type: 'limit', book: null, position: undefined })).toMatchObject({ feeRole: null, venueFee: null });
  });

  it('#15534: a fee is drawn with two to four decimals, rounded against the trader; a rate as the Fees page draws it', () => {
    expect(feeDrawn('0.3269475')).toBe('0.327');
    expect(feeDrawn('0.0363275')).toBe('0.0364');
    expect(feeDrawn('0.5')).toBe('0.50');
    expect(feeDrawn('-0.01234')).toBe('-0.0123');
    expect(ratePercent('4.5')).toBe('0.045');
    expect(ratePercent('0.5')).toBe('0.005');
  });
});
