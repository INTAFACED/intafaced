import { describe, expect, it } from 'vitest';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { lateStop } from './exit-figures';
import { liquidationDistance, nearLiquidation, stopOf, urgencyOf } from './position-urgency';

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
    expect(urgencyOf(read(stopOrder('49', '2')), false)).toBe(urgencyOf({ kind: 'none' }, false));
    const unread = long({ liquidationPrice: { known: false } });
    expect(stopOf(unread, { resting: [stopOrder('49', '2')], protections: [], fills: opened })).toMatchObject({ late: null, part: null });
  });

  // Catches: a short's stop judged as if it were a long's.
  it('knows a stop that liquidation comes before, for a long and mirrored for a short', () => {
    const late = (side: 'long' | 'short', liquidation: string, price: string) =>
      lateStop({ side, liquidationPrice: { known: true, value: liquidation } }, price);
    expect([late('long', '54087', '54000'), late('long', '54087', '55000')]).toEqual([true, false]);
    expect([late('short', '64000', '64100'), late('short', '64000', '63000')]).toEqual([true, false]);
  });

  // Catches: "No stop" shown while the venue's orders are still being read; an unread list and an empty one differ only in null, which every type here allows.
  it('says nothing about the stop until both reads are in', () => {
    expect(stopOf(long(), { resting: null, protections: [], fills: opened })).toEqual({ kind: 'unread' });
    expect(stopOf(long(), { resting: [], protections: null, fills: opened })).toEqual({ kind: 'unread' });
  });

  // Catches: a row near liquidation jumping in and out of first place while its price ticks around the limit; the two limits are plain numbers, and no test that draws once sees the second reading.
  it('calls a position near liquidation under 3% and lets go only past 3.5%', () => {
    const at = (value: string) => long({ liquidationPrice: { known: true, value } });
    expect(liquidationDistance(at('97'))).toBe('0.03');
    expect(nearLiquidation(at('97'), false)).toBe(true);
    expect(nearLiquidation(at('96.8'), false)).toBe(false);
    expect(nearLiquidation(at('96.8'), true)).toBe(true);
    expect(nearLiquidation(at('96.4'), true)).toBe(false);
    expect(liquidationDistance(long({ side: 'short', liquidationPrice: { known: true, value: '110' } }))).toBe('0.1');
    expect(liquidationDistance(long({ liquidationPrice: { known: false } }))).toBeNull();
  });

  // Catches: two needs swapped or given the same place, so a lost stop sits under a part stop; the places are sort strings no type orders, and the table's test holds no lost stop.
});

// Catches: cancelled orders listed above orders that can still fill; a status is any string to the sort, and the venue's own order of answers hides it in a list of one kind.
// Catches: a row moving under the pointer as prices change, so a press lands on another position, or a new row landing between held ones; any order of the same rows types the same.
