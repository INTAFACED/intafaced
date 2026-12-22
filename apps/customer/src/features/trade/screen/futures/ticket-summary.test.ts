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
      liquidationOnAccount: null,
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

  // Catches: the ticket switching to the order's own margin while the account is unread, so one order shows 33,184 and then 43,564; both are valid strings, and each formula is right for its own question.
  it('J-derivatives-01 #6 (#14642): a cross long gets the price its whole account backs, and no other while the account is unread', () => {
    const cross = { ...base, position: { leverageBps: 50_000, marginMode: 'cross' as const } };
    expect(ticketSummary({ ...cross, crossAvailable: '500' })).toMatchObject({ liquidationGap: null });
    expect(ticketSummary({ ...cross, crossAvailable: '500' })?.liquidationOnAccount).toMatch(/^51\.33/);
    expect(ticketSummary(cross)).toMatchObject({ liquidation: null, liquidationOnAccount: null, liquidationGap: 'account' });
  });

  // Catches: an estimate that leaves out the opening fee, the maintenance rate or the money the account already holds; the venue states its own price only after the fill, so nothing else on the desk compares the two.
  it('agrees with the price the test venue gave for three real cross fills, to one price step', () => {
    const btc = {
      ...MARKET,
      tickSize: '0.1',
      maxLeverageBps: 400_000,
      marginTiers: {
        known: true as const,
        value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
      },
    };
    const fills = [
      { side: 'buy' as const, size: '0.001', entry: '45317', crossAvailable: '25.130835', venue: 20_464.6 },
      { side: 'buy' as const, size: '0.001', entry: '45246', crossAvailable: '24.877054', venue: 20_649.689113924 },
      { side: 'sell' as const, size: '0.0003', entry: '45259', crossAvailable: '25.049334', venue: 127_144.846090535 },
    ];
    for (const { venue, ...fill } of fills) {
      const ours = ticketSummary({ ...base, ...fill, market: btc, position: { leverageBps: 200_000, marginMode: 'cross' } });
      expect(Math.abs(Number(ours?.liquidationOnAccount) - venue), `${fill.side} at ${fill.entry}`).toBeLessThanOrEqual(0.15);
    }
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
      liquidationOnAccount: null,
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
    const held = {
      ...long,
      side: 'long' as const,
      size: '0.5',
      markPrice: '60000',
      unrealisedPnl: '0',
      margin: '3000',
    };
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

  describe('an order that adds to a position already held (#16252)', () => {
    const five = { leverageBps: 50_000, marginMode: 'isolated' as const };
    const flat = {
      ...MARKET,
      tickSize: '0.1',
      marginTiers: { known: false },
      maintenanceMarginRate: { known: true, value: '0.005' },
    } as const;
    const marginTiers = {
      known: true as const,
      value: [
        { fromNotional: '0', maxLeverageBps: 250_000, maintenanceRate: '0.02', maintenanceDeduction: '0' },
        { fromNotional: '1000', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '30' },
      ],
    };
    const tiered = { ...flat, marginTiers };
    const long = { ...five, side: 'long' as const, size: '0.246', markPrice: '3000', unrealisedPnl: '-0.246', margin: '147.6492' };
    const short = { ...long, side: 'short' as const, unrealisedPnl: '0.246' };
    const buy = { ...base, size: '0.1', entry: '2000', builderFeeBps: null, position: five, held: long };
    const sell = { ...buy, side: 'sell' as const, entry: '4000', held: short };

    // Catches: the new order priced as if it stood alone (1,610.0 where the venue's review says 2,182.9), or a short added to with a sign turned round; strings in and out, so types and lint pass it.
    it('shows the liquidation price of the whole isolated position, long and short, by plain rate and by margin tier', () => {
      const at = (order: Parameters<typeof ticketSummary>[0]) => ticketSummary(order)?.liquidation;
      expect(at({ ...buy, market: flat, held: undefined })).toBe('1610');
      expect(at({ ...buy, market: flat })).toMatch(/^2182\.9/);
      expect(at({ ...sell, market: flat })).toMatch(/^3931\.2/);
      expect(at({ ...buy, market: tiered })).toBe('2213.9');
      expect(at({ ...sell, market: tiered })).toBe('3841.7');
    });

    // Catches: a figure made up from the held position's old margin while a new leverage waits for its signature, or a liquidation price of zero where the margin covers the position; both are valid strings.
    it('names why there is no price: a new leverage not signed yet, or a margin that covers the whole position', () => {
      const unsigned = ticketSummary({ ...buy, market: flat, position: { ...five, leverageBps: 100_000 } });
      expect(unsigned).toMatchObject({ liquidation: null, liquidationGap: 'unsigned' });
      const covered = ticketSummary({ ...buy, market: flat, held: { ...long, margin: '2000' } });
      expect(covered).toMatchObject({ liquidation: null, liquidationGap: 'none' });
    });

    // Catches: the figure a cross order's stop is checked against leaving out the position already held, so a stop past it goes unflagged; the other cross test holds no position.
    it('counts the position held in the cross account’s figure too', () => {
      const cross = { leverageBps: 50_000, marginMode: 'cross' as const };
      const s = ticketSummary({ ...buy, market: tiered, position: cross, held: { ...long, ...cross }, crossAvailable: '100' });
      expect(s?.liquidationOnAccount).toBe('2428.2');
    });
  });

  // Catches: a ticket fee rounded down or to the cent, so the drawn fee is less than the venue and we charge; string in, string out, so types and lint pass it.
  it('#15534: a fee is drawn with two to four decimals, rounded against the trader; a rate as the Fees page draws it', () => {
    expect(feeDrawn('0.3269475')).toBe('0.327');
    expect(feeDrawn('0.0363275')).toBe('0.0364');
    expect(feeDrawn('0.5')).toBe('0.50');
    expect(feeDrawn('-0.01234')).toBe('-0.0123');
    expect(ratePercent('4.5')).toBe('0.045');
    expect(ratePercent('0.5')).toBe('0.005');
  });
});
