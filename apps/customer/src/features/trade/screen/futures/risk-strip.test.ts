import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { dec, str, sub, times } from '../../../../data/decimal';
import { lossInCents, restingLines, riskOf } from './risk-strip';

const position = (over: Partial<VenuePosition>): VenuePosition =>
  ({
    symbol: 'BTC-PERP',
    side: 'long',
    size: '0.5',
    entryPrice: '96000',
    markPrice: '97000',
    unrealisedPnl: '500',
    ...over,
  }) as VenuePosition;
const trigger = (over: Partial<VenueOrder> & { at: string; role: string }): VenueOrder =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'trigger',
    reduceOnly: true,
    remaining: '0.5',
    trigger: { price: over.at, source: 'mark', role: over.role, state: 'waiting', triggeredAt: null, failure: null },
    ...over,
  }) as VenueOrder;

// What closing at a price nets, here before fees (the arithmetic of the totals), and one that knows no fees at all.
const gross = (p: VenuePosition, price: string) => {
  const move = times(sub(dec(price)!, dec(p.entryPrice)!), dec(p.size)!);
  return str(p.side === 'long' ? move : -move);
};
const unknown = () => null;

describe('riskOf (J-derivatives-32 #1)', () => {
  it("open P&L is the close at the mark after fees in and out, never the venue's before-fee figure (#12032)", () => {
    // The desk walk's fill: 0.01 BTC-PERP long at 60,010, mark 60,010; the venue reports 0 open, yet 0.300050 of
    // opening fees are paid and the close at the mark pays 0.01 × 60,010 × 5.5 bps = 0.330055 more.
    const fresh = position({ size: '0.01', entryPrice: '60010', markPrice: '60010', unrealisedPnl: '0' });
    const afterFees = (p: VenuePosition, price: string) => {
      const close = times(dec(price)!, dec(p.size)!);
      return str(sub(sub(dec(gross(p, price))!, dec('0.30005')!), (close * 55n) / 100_000n));
    };
    expect(riskOf([fresh], [], afterFees).open).toBe('-0.630105');
    expect(riskOf([fresh], [], unknown)).toMatchObject({ open: null, feesUnknown: true });
  });
  it('names why a figure is not known: a fee unpublished on any position in it, else opening fills out of history (#12053)', () => {
    const eth = position({ symbol: 'ETH-PERP', entryPrice: '3000', size: '1', markPrice: '3010' });
    const ethStop = trigger({ symbol: 'ETH-PERP', at: '2900', role: 'stop_loss' });
    const orders = [trigger({ at: '95000', role: 'stop_loss' }), trigger({ at: '98500', role: 'take_profit' }), ethStop];
    const why = (p: VenuePosition): 'fees' | 'history' => (p.symbol === 'ETH-PERP' ? 'fees' : 'history');
    const r = riskOf([position({}), eth], orders, unknown, why);
    expect(r.unknownBecause).toEqual({ open: 'fees', ifStops: 'fees', ifTargets: 'history' });
    expect(riskOf([position({})], orders, gross, why).unknownBecause).toEqual({ open: null, ifStops: null, ifTargets: null });
    expect(riskOf([position({})], orders, unknown).unknownBecause).toEqual({ open: 'fees', ifStops: 'fees', ifTargets: 'fees' });
  });
});

describe('restingLines', () => {
  const limit = (over: Partial<VenueOrder>): VenueOrder =>
    ({
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      price: '95000',
      remaining: '0.05',
      status: 'open',
      reduceOnly: false,
      ...over,
    }) as VenueOrder;
  it("draws each of the market's resting limit orders at its price with what is left of it", () => {
    const orders = [
      limit({}),
      limit({ side: 'sell', price: '99000', remaining: '0.02', status: 'partially_filled' }),
      limit({ symbol: 'ETH-PERP' }),
      limit({ status: 'canceled' }),
      limit({ remaining: '0' }),
      trigger({ at: '95000', role: 'stop_loss' }),
    ];
    expect(restingLines('BTC-PERP', orders)).toEqual([
      { price: '95000', side: 'buy', size: '0.05' },
      { price: '99000', side: 'sell', size: '0.02' },
    ]);
  });
});

// The ticket's sizing line shows the loss at the stop in cents, never understated, never "249.997320192 USDC".
describe('lossInCents', () => {
  it('rounds the loss at the stop up to the cent and writes both places', () => {
    expect(lossInCents('249.997320192', '250')).toBe('250.00');
    expect(lossInCents('49.969605', '50')).toBe('49.97');
    expect(lossInCents('10.5896525', '12')).toBe('10.59');
    expect(lossInCents('12.3', '50')).toBe('12.30');
    expect(lossInCents('7', '50')).toBe('7.00');
    expect(lossInCents('1234.5', '5000')).toBe('1234.50');
  });

  it('shows the exact loss where the cent above it would read more than the risk typed', () => {
    expect(lossInCents('49.9985', '49.999')).toBe('49.9985');
    expect(lossInCents('49.9985', ' 50 ')).toBe('50.00');
  });
});
