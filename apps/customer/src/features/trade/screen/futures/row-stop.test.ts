import { describe, expect, it } from 'vitest';
import { dec } from '../../../../data/decimal';
import type { VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { netAt, type FeeBasis } from './exit-figures';
import {
  atDistance,
  beyondPrice,
  canLoseMore,
  droppedBy,
  entryStop,
  nearestStop,
  openingStopPrice,
  pastLiquidation,
  stepOf,
  stepped,
  type PickedStop,
} from './row-stop';

const position = (side: 'long' | 'short', over: Partial<VenuePosition> = {}): VenuePosition =>
  ({
    symbol: 'BTC-PERP',
    side,
    size: '0.25',
    entryPrice: '58790.2',
    markPrice: '59990',
    unrealisedPnl: '0',
    margin: '1000',
    marginMode: 'cross',
    leverageBps: 100_000,
    liquidationPrice: { known: false },
    maintenanceMargin: { known: false },
    ...over,
  }) as VenuePosition;
const fees = (openingFees: string, bps: string): FeeBasis => ({
  ok: true,
  openingFees: dec(openingFees)!,
  closeFeeBps: dec(bps)!,
  trade: null,
});

// Catches: a stop on a short moved, clamped or judged as if it were a long's.
describe('a stop keeps to the safe side of the price, for a long and mirrored for a short', () => {
  it('steps by a round amount for the price, ten times that with Shift, and never less than the tick', () => {
    expect([stepOf('59990', '1'), stepOf('3000', '0.1'), stepOf('100', '0.001'), stepOf('0.4321', '0.00001'), stepOf('100', '1')]).toEqual([
      '20',
      '1',
      '0.02',
      '0.0001',
      '1',
    ]);
    const long = position('long');
    expect([stepped(long, '57000', 'up', false, '1'), stepped(long, '57000', 'down', true, '1')]).toEqual(['57020', '56800']);
  });

  it('stops one tick short of the price, below it for a long and above it for a short', () => {
    expect([nearestStop(position('long'), '1'), nearestStop(position('short'), '1')]).toEqual(['59989', '59991']);
    expect(stepped(position('long'), '59980', 'up', false, '1')).toBe('59989');
    expect(stepped(position('short'), '60000', 'down', false, '1')).toBe('59991');
    expect(nearestStop(position('long', { markPrice: '10000' }), '0.1')).toBe('9999.9');
    expect(nearestStop(position('long', { markPrice: '3000.55' }), '0.1')).toBe('3000.5');
  });

  it('calls it farther only when the trader can lose more', () => {
    expect([canLoseMore(position('long'), '57000', '56980'), canLoseMore(position('long'), '57000', '57020')]).toEqual([true, false]);
    expect([canLoseMore(position('short'), '61000', '61020'), canLoseMore(position('short'), '61000', '60980')]).toEqual([true, false]);
    expect(canLoseMore(position('long'), null, '57000')).toBe(false);
  });

  it('knows a price the market has passed, and a stop that liquidation comes before', () => {
    expect([beyondPrice(position('long'), '59990'), beyondPrice(position('short'), '59990')]).toEqual([true, true]);
    expect(beyondPrice(position('long', { markPrice: '' }), '57000')).toBeNull();
    const at = (value: string) => ({ liquidationPrice: { known: true, value } }) as Partial<VenuePosition>;
    expect([pastLiquidation(position('long', at('54087')), '54000'), pastLiquidation(position('long', at('54087')), '55000')]).toEqual([
      true,
      false,
    ]);
    expect([pastLiquidation(position('short', at('64000')), '64100'), pastLiquidation(position('short', at('64000')), '63000')]).toEqual([
      true,
      false,
    ]);
  });
});

// Catches: a break-even stop that still loses the fees, or one offered where it would close the position at once.
it.each(['long', 'short'] as const)(
  'the entry with fees gives back every cent on a %s, and is refused on the wrong side of the price',
  (side) => {
    const won = position(side, { markPrice: side === 'long' ? '61000' : '56000' });
    const basis = fees('7.35', '5');
    const at = entryStop(won, basis, '1');
    expect(at.ok).toBe(true);
    const net = (price: string) => dec(netAt(won, price, basis))!;
    const price = at.ok ? at.price : '';
    expect(net(price)).toBeGreaterThanOrEqual(0n);
    expect(net(String(Number(price) + (side === 'long' ? -1 : 1)))).toBeLessThan(0n);
    expect(entryStop(position(side, { markPrice: '58790.2' }), basis, '1')).toEqual({ ok: false, why: 'beyond' });
    expect(entryStop(won, { ok: false, missing: 'fees' }, '1')).toEqual({ ok: false, why: 'unread' });
    expect(entryStop(won, null, '1')).toEqual({ ok: false, why: 'unread' });
  },
);

// Catches: a first stop past the liquidation price, where it can never fill, and a distance that lands on the wrong side.
it('a first stop starts one percent away or halfway to the liquidation, and a distance is kept on the losing side', () => {
  expect([openingStopPrice(position('long'), '1'), openingStopPrice(position('short'), '1')]).toEqual(['59390', '60590']);
  const near = position('short', { markPrice: '3000', liquidationPrice: { known: true, value: '3044.5' } } as Partial<VenuePosition>);
  expect(openingStopPrice(near, '0.1')).toBe('3022.3');
  expect([atDistance(position('long'), '1790.2', '1'), atDistance(position('short'), '1790.2', '1')]).toEqual(['58199', '61781']);
  expect(atDistance(position('long'), null, '1')).toBeNull();
});

const picked: PickedStop = { owner: '0x1', symbol: 'BTC-PERP', side: 'long', orderId: '0xA1', from: '57000', to: '57020' };
const stop = (id: string, price: string): VenueOrder =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    venueClientOrderId: id,
    reduceOnly: true,
    trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  }) as VenueOrder;
const reads = { positions: [position('long')], resting: [stop('0xa1', '57000')], fills: [] as VenueFill[], protections: [] };

// Catches: a change that outlives its stop or its position and is sent to whatever rests there now.
it('the change is dropped when the stop or the position it was picked up on is gone, and never because a read failed', () => {
  const why = (over: Partial<typeof reads>, one = picked) => droppedBy(one, { ...reads, ...over });
  expect(why({})).toBeNull();
  expect(why({ positions: [] })).toBe('closed');
  expect(why({ positions: [position('short')] })).toBe('flipped');
  expect(why({ resting: [] })).toBe('gone');
  expect(why({ resting: [stop('0xb2', '57000')] })).toBe('gone');
  expect(why({ resting: [stop('0xa1', '56000')] })).toBe('moved');
  expect(why({ positions: [], fills: [{ venueClientOrderId: '0xa1' } as VenueFill] })).toBe('filled');
  expect(droppedBy(picked, { positions: null, resting: null, fills: null, protections: null })).toBeNull();
  const first = { ...picked, orderId: null, from: null };
  expect([why({ resting: [] }, first), why({}, first)]).toEqual([null, 'exists']);
});
