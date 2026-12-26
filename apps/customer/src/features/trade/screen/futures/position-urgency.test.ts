import { describe, expect, it } from 'vitest';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { liquidationDistance, stopOf } from './position-urgency';

const long = (over: Partial<VenuePosition> = {}) =>
  ({
    symbol: 'BTC-PERP',
    side: 'long',
    size: '2',
    markPrice: '100',
    liquidationPrice: { known: true, value: '50' },
    ...over,
  }) as VenuePosition;
const stopOrder = (price: string, remaining: string, over: Partial<VenueOrder> = {}) =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    status: 'open',
    reduceOnly: true,
    amount: remaining,
    remaining,
    trigger: { price, role: 'stop_loss', state: 'waiting' },
    ...over,
  }) as VenueOrder;
const protection = (over: Partial<ProtectionView>) =>
  ({
    id: 'p1',
    symbol: 'BTC-PERP',
    side: 'sell',
    role: 'stop_loss',
    status: 'armed',
    restsOn: 'engine',
    triggerPrice: '90',
    currentTrigger: null,
    quantity: '2',
    placedAt: '2026-12-01T11:00:00Z',
    parentClientOrderId: null,
    cancelReason: null,
    ...over,
  }) as ProtectionView;
const opened = [
  { symbol: 'BTC-PERP', side: 'buy', amount: '2', filledAt: '2026-12-01T10:00:00Z', venueClientOrderId: 'o1' },
] as VenueFill[];

describe('what a position still needs', () => {
  // Catches: a position whose stop covers only part of it, or rests on our engine, reading as unprotected or as fully protected; both answers have a valid shape, and the table's own test holds one stop per position.
  it('names the nearest stop, how many more there are, and the part they cover', () => {
    const read = (resting: VenueOrder[], protections: ProtectionView[] = []) => stopOf(long(), { resting, protections, fills: opened });
    expect(read([stopOrder('80', '1'), stopOrder('95', '0.5')])).toEqual({
      kind: 'set',
      price: '95',
      others: 1,
      part: { covers: '1.5', of: '2' },
      late: null,
    });
    expect(read([stopOrder('80', '2')])).toEqual({ kind: 'set', price: '80', others: 0, part: null, late: null });
    expect(read([], [protection({})])).toEqual({ kind: 'set', price: '90', others: 0, part: null, late: null });
    expect(read([])).toEqual({ kind: 'none' });
    expect(read([], [protection({ status: 'cancelled', cancelReason: 'venue_cancelled' })])).toMatchObject({ kind: 'lost' });
  });

  // Catches: a row that shows a stop the liquidation comes before as a stop like any other, or counts it into what is covered.
  it('marks a stop the liquidation comes before, and never counts it as cover', () => {
    const read = (...resting: VenueOrder[]) => stopOf(long(), { resting, protections: [], fills: opened });
    expect(read(stopOrder('50', '2'))).toMatchObject({ kind: 'set', price: '50', part: null, late: '50' });
    expect(read(stopOrder('49', '1'), stopOrder('95', '1'))).toMatchObject({ price: '95', part: { covers: '1', of: '2' }, late: null });
    const unread = long({ liquidationPrice: { known: false } });
    expect(stopOf(unread, { resting: [stopOrder('49', '2')], protections: [], fills: opened })).toMatchObject({ late: null, part: null });
  });

  // Catches: "No stop" shown while the venue's orders are still being read; an unread list and an empty one differ only in null, which every type here allows.
  it('says nothing about the stop until both reads are in', () => {
    expect(stopOf(long(), { resting: null, protections: [], fills: opened })).toEqual({ kind: 'unread' });
    expect(stopOf(long(), { resting: [], protections: null, fills: opened })).toEqual({ kind: 'unread' });
  });

  // Catches: a distance with its sign turned round for a short, or one made up where the exchange names no liquidation price.
  it('says how far the liquidation is as a share of the price, and nothing where it isn’t known', () => {
    expect(liquidationDistance(long({ liquidationPrice: { known: true, value: '97' } }))).toBe('0.03');
    expect(liquidationDistance(long({ side: 'short', liquidationPrice: { known: true, value: '110' } }))).toBe('0.1');
    expect(liquidationDistance(long({ liquidationPrice: { known: false } }))).toBeNull();
  });
});
