import { describe, expect, it } from 'vitest';
import type { VenueFill, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { dec, str, sub, times } from '../../../../data/decimal';
import { lossInCents, restingLines, riskOf, sizeFromRisk, type NetAt } from './risk-strip';
import { feeBasis, netAt } from './exit-figures';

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

const gross = (p: VenuePosition, price: string) => {
  const move = times(sub(dec(price)!, dec(p.entryPrice)!), dec(p.size)!);
  return str(p.side === 'long' ? move : -move);
};
const unknown = () => null;

describe('riskOf (J-derivatives-32 #1)', () => {
  it('totals a long at its stop and its target, with each figure from the net it is given', () => {
    const r = riskOf([position({})], [trigger({ at: '95000', role: 'stop_loss' }), trigger({ at: '98500', role: 'take_profit' })], gross);
    expect(r).toMatchObject({ open: '500', ifStops: '-500', ifTargets: '1250', noStop: [], noTarget: [], feesUnknown: false, count: 1 });
  });
  it('signs a short the other way, and only counts triggers on the side that closes it', () => {
    const short = position({ side: 'short', entryPrice: '3400', size: '2', unrealisedPnl: '-20' });
    const r = riskOf(
      [short],
      [
        trigger({ symbol: 'BTC-PERP', side: 'buy', at: '3500', role: 'stop_loss' }),
        trigger({ side: 'sell', at: '3300', role: 'take_profit' }),
      ],
      gross,
    );
    expect(r.ifStops).toBe('-200');
    expect(r.noTarget).toEqual(['BTC-PERP']);
    expect(r.ifTargets).toBeNull();
  });
  it('a position with no stop is named, and there is no stop total in its place, never its open result', () => {
    const long = position({});
    const short = position({ symbol: 'ETH-PERP', side: 'short', entryPrice: '3000', size: '1', unrealisedPnl: '12.5' });
    const r = riskOf([long, short], [trigger({ at: '95000', role: 'stop_loss' }), trigger({ at: '98500', role: 'take_profit' })], gross);
    expect(r).toMatchObject({ ifStops: null, noStop: ['ETH-PERP'], ifTargets: '1250', noTarget: ['ETH-PERP'] });
  });
  it('with a fee not known, no total after fees is shown', () => {
    const r = riskOf([position({})], [trigger({ at: '95000', role: 'stop_loss' })], unknown);
    expect(r).toMatchObject({ ifStops: null, feesUnknown: true });
  });
  it("open P&L is the close at the mark after fees in and out, never the venue's before-fee figure (#12032)", () => {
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

describe('riskOf: each exit closes what it rests for, in the order the price meets it (J-derivatives-32 #1)', () => {
  // 0.5 ETH long from 2000, mark 2010, opened for 0.1 in fees; the close pays 5 bps.
  const eth = position({ symbol: 'ETH-PERP', size: '0.5', entryPrice: '2000', markPrice: '2010', unrealisedPnl: '5' });
  const opened = [
    { symbol: 'ETH-PERP', side: 'buy', amount: '0.5', venueFee: '0.1', builderFee: '0', filledAt: '2026-12-20T03:00:00Z' },
  ] as VenueFill[];
  const basis = feeBasis(eth, opened, { takerFeeBps: { known: true, value: '5' } }, { builder: { feeBps: '0' } } as VenueUp);
  const afterFees: NetAt = (p, price, slice) => netAt(p, price, basis, slice);
  const exit = (role: 'stop_loss' | 'take_profit', size: string, at: string, source = 'mark') =>
    ({
      ...trigger({ symbol: 'ETH-PERP', at, role, remaining: size }),
      trigger: { price: at, source, role, state: 'waiting', triggeredAt: null, failure: null },
    }) as VenueOrder;

  it('a whole-size stop keeps its full figure: 0.5 at 1900 loses 50 + 0.475 out + 0.1 in', () => {
    expect(riskOf([eth], [exit('stop_loss', '0.5', '1900')], afterFees)).toMatchObject({ ifStops: '-50.575', stopsPart: [] });
  });

  it('a stop for 0.1 of 0.5 counts only the 0.1 it closes, and names the 0.4 left open', () => {
    const r = riskOf([eth], [exit('stop_loss', '0.1', '1900')], afterFees);
    expect(r.ifStops).toBe('-10.115');
    expect(r.stopsPart).toEqual([{ symbol: 'ETH-PERP', covers: '0.1', of: '0.5', rest: '0.4' }]);
  });

  it('the same stops in either order give the same answer: 0.1 at 1900 and 0.4 at 1800', () => {
    const a = exit('stop_loss', '0.1', '1900');
    const b = exit('stop_loss', '0.4', '1800');
    expect(riskOf([eth], [a, b], afterFees)).toMatchObject({ ifStops: '-90.555', stopsPart: [] });
    expect(riskOf([eth], [b, a], afterFees)).toMatchObject({ ifStops: '-90.555', stopsPart: [] });
  });

  it('stops resting for more than the position close it once, at the stop the fall meets first, whatever order they come in', () => {
    const near = exit('stop_loss', '0.5', '1900');
    const far = exit('stop_loss', '0.5', '1800');
    expect(riskOf([eth], [far, near], afterFees).ifStops).toBe('-50.575');
    expect(riskOf([eth], [near, far], afterFees).ifStops).toBe('-50.575');
    const over = [exit('stop_loss', '0.4', '1900'), exit('stop_loss', '0.4', '1800')];
    expect(riskOf([eth], over, afterFees).ifStops).toBe(riskOf([eth], [...over].reverse(), afterFees).ifStops);
    expect(riskOf([eth], over, afterFees)).toMatchObject({ ifStops: '-60.57', stopsPart: [] });
  });

  it('overlapping stops on different trigger sources have no fixed order, so no total is made up for them', () => {
    const r = riskOf([eth], [exit('stop_loss', '0.5', '1900', 'mark'), exit('stop_loss', '0.5', '1800', 'last')], afterFees);
    expect(r).toMatchObject({ ifStops: null, noStop: [], unknownBecause: { ifStops: 'overlap' } });
    const apart = riskOf([eth], [exit('stop_loss', '0.1', '1900', 'mark'), exit('stop_loss', '0.4', '1800', 'last')], afterFees);
    expect(apart.ifStops).toBe('-90.555');
  });

  it('an exit with no size is not counted as the whole position', () => {
    expect(riskOf([eth], [exit('stop_loss', '0', '1900')], afterFees)).toMatchObject({
      ifStops: null,
      unknownBecause: { ifStops: 'size' },
    });
  });

  it('targets the same way: partial, in either order, and whole', () => {
    const near = exit('take_profit', '0.1', '2100');
    const far = exit('take_profit', '0.4', '2200');
    const part = riskOf([eth], [near], afterFees);
    expect(part.ifTargets).toBe('9.875');
    expect(part.targetsPart).toEqual([{ symbol: 'ETH-PERP', covers: '0.1', of: '0.5', rest: '0.4' }]);
    expect(riskOf([eth], [near, far], afterFees).ifTargets).toBe(riskOf([eth], [far, near], afterFees).ifTargets);
    expect(riskOf([eth], [far, near], afterFees)).toMatchObject({ ifTargets: '89.355', targetsPart: [] });
  });

  it('a short meets its stops on the way up: the lower buy stop fills first', () => {
    const short = { ...eth, side: 'short' } as VenuePosition;
    const shortFees = feeBasis(short, [{ ...opened[0]!, side: 'sell' }], { takerFeeBps: { known: true, value: '5' } }, {
      builder: { feeBps: '0' },
    } as VenueUp);
    const net: NetAt = (p, price, slice) => netAt(p, price, shortFees, slice);
    const stop = (size: string, at: string) => ({ ...exit('stop_loss', size, at), side: 'buy' }) as VenueOrder;
    const a = stop('0.5', '2100');
    const b = stop('0.5', '2200');
    expect(riskOf([short], [b, a], net).ifStops).toBe('-50.625');
    expect(riskOf([short], [a, b], net).ifStops).toBe('-50.625');
  });

  it('the slices of one position share its opening fees exactly: 0.1 and 0.4 at one price make the whole', () => {
    const a = netAt(eth, '1900', basis, { size: '0.1', before: '0' });
    const b = netAt(eth, '1900', basis, { size: '0.4', before: '0.1' });
    expect(str(dec(a)! + dec(b)!)).toBe(netAt(eth, '1900', basis));
    expect(netAt(eth, '1900', basis, { size: '0.4', before: '0.2' })).toBeNull();
  });

  it('open orders not read give no stop or target total, and never "none set"', () => {
    const r = riskOf([eth], null, afterFees);
    expect(r).toMatchObject({
      ifStops: null,
      ifTargets: null,
      noStop: [],
      noTarget: [],
      unknownBecause: { ifStops: 'orders', ifTargets: 'orders' },
    });
    expect(r.open).not.toBeNull();
    expect(riskOf([eth], [], afterFees)).toMatchObject({ noStop: ['ETH-PERP'], noTarget: ['ETH-PERP'], unknownBecause: { ifStops: null } });
  });
});

describe('sizeFromRisk', () => {
  const fees = { venueInBps: '4.5', venueOutBps: '4.5', builderBps: '1' };
  const base = { risk: '50', entry: '3000', stop: '2950', mark: '3000', lot: '0.001', side: 'buy' as const, fees, minNotional: null };
  it('refuses, naming why, rather than guessing', () => {
    expect(sizeFromRisk({ ...base, stop: '' })).toEqual({ ok: false, reason: 'no_stop' });
    expect(sizeFromRisk({ ...base, entry: null })).toEqual({ ok: false, reason: 'no_entry' });
    expect(sizeFromRisk({ ...base, risk: 'abc' })).toEqual({ ok: false, reason: 'no_risk' });
    expect(sizeFromRisk({ ...base, fees: { ...fees, builderBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
    expect(sizeFromRisk({ ...base, fees: { ...fees, venueOutBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
    const unread = { ...fees, venueUnread: true };
    expect(sizeFromRisk({ ...base, fees: { ...unread, venueOutBps: null } })).toEqual({ ok: false, reason: 'fee_unread' });
    expect(sizeFromRisk({ ...base, fees: { ...unread, builderBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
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
