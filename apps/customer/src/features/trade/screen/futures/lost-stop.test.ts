import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueFill, VenueOrder } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { lostStop, ofOpenPosition, positionStart } from './lost-stop';

const LONG = { symbol: 'ETH-PERP', side: 'long' as const, size: '0.03' };

const fill = (side: 'buy' | 'sell', amount: string, at: string, order: string | null = null): VenueFill =>
  ({ symbol: 'ETH-PERP', side, amount, filledAt: `2026-12-05T${at}.000Z`, venueClientOrderId: order }) as VenueFill;

const stop = (over: Partial<ProtectionView>): ProtectionView =>
  ({
    id: over.id ?? 'protection:0xabc:stop_loss:s1',
    kind: 'stop_loss',
    role: 'stop_loss',
    restsOn: 'venue',
    symbol: 'ETH-PERP',
    side: 'sell',
    quantity: '0.03',
    triggerPrice: '1409.9',
    status: 'cancelled',
    cancelReason: null,
    parentClientOrderId: null,
    placedAt: '2026-12-05T10:40:16.000Z',
    ...over,
  }) as ProtectionView;

const OPENED = [fill('buy', '0.03', '10:40:14', '0xentry')];

let restingStop: VenueOrder;
beforeAll(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-05T10:45:00.000Z') });
  const { orders } = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  restingStop = { ...orders.find((o) => o.trigger?.role === 'stop_loss')!, symbol: LONG.symbol, side: 'sell' };
});
afterAll(() => {
  vi.useRealTimers();
});

describe('a stop the open position lost', () => {
  it('names the stop cancelled while the position stayed open, with none armed', () => {
    expect(lostStop(LONG, [stop({})], OPENED, [])?.triggerPrice).toBe('1409.9');
  });

  it('names the newest one when several were cancelled', () => {
    const older = stop({ id: 'a', triggerPrice: '1400', placedAt: '2026-12-05T10:40:16.000Z' });
    const newer = stop({ id: 'b', triggerPrice: '1402.5', placedAt: '2026-12-05T10:41:00.000Z' });
    expect(lostStop(LONG, [newer, older], OPENED, [])?.id).toBe('b');
  });

  it('says nothing while a stop is armed or firing on the closing side (a move that worked)', () => {
    expect(lostStop(LONG, [stop({}), stop({ id: 'n', status: 'armed', triggerPrice: '1402.5' })], OPENED, [])).toBeNull();
    expect(lostStop(LONG, [stop({}), stop({ id: 'n', status: 'triggered' })], OPENED, [])).toBeNull();
  });

  it('still warns when only a target or an opening-side stop is armed', () => {
    const target = stop({ id: 't', role: 'take_profit', kind: 'take_profit', status: 'armed' });
    const wrongSide = stop({ id: 'w', side: 'buy', status: 'armed' });
    expect(lostStop(LONG, [stop({}), target, wrongSide], OPENED, [])?.id).toBe('protection:0xabc:stop_loss:s1');
  });

  it('counts no stop the venue ended with a position or a filled pair', () => {
    expect(lostStop(LONG, [stop({ cancelReason: 'position_closed' })], OPENED, [])).toBeNull();
    expect(lostStop(LONG, [stop({ cancelReason: 'linked' })], OPENED, [])).toBeNull();
    expect(lostStop(LONG, [stop({ cancelReason: 'margin' })], OPENED, [])?.cancelReason).toBe('margin');
  });

  // Catches: a reason that sounds like the position's end silencing the warning while the position stands bare (#16771); every reason is a plain word to the types.
  it.each(['reduce_only', 'sibling_filled', 'liquidated'])('still warns of a stop the venue ended as %s', (cancelReason) => {
    expect(lostStop(LONG, [stop({ cancelReason })], OPENED, [])?.cancelReason).toBe(cancelReason);
  });

  // Catches: part of an entry filled, the rest cancelled, and nobody told that the stop left with it and the position stands bare.
  it('counts a stop that left with its entry only when that entry opened this position', () => {
    const left = (parentClientOrderId: string) => lostStop(LONG, [stop({ cancelReason: 'entry_ended', parentClientOrderId })], OPENED, []);
    expect(left('0xentry')?.cancelReason).toBe('entry_ended');
    expect(left('0xanother')).toBeNull();
  });

  it('counts no stop an earlier position had', () => {
    const fills = [fill('buy', '0.02', '10:05:00'), fill('sell', '0.02', '10:20:00'), ...OPENED];
    expect(lostStop(LONG, [stop({ placedAt: '2026-12-05T10:10:00.000Z' })], fills, [])).toBeNull();
  });

  it('counts a stop attached to the order that opened it, placed before its fill', () => {
    const attached = stop({ parentClientOrderId: '0xentry', placedAt: '2026-12-05T10:40:13.000Z' });
    expect(lostStop(LONG, [attached], OPENED, [])?.parentClientOrderId).toBe('0xentry');
    expect(lostStop(LONG, [stop({ placedAt: '2026-12-05T10:40:13.000Z' })], OPENED, [])).toBeNull();
  });

  // Catches: "No stop" shown over a stop the venue holds that our list of exits leaves out (moved by placing it anew, or set outside INTAFACED); both lists are typed alike, and every other case gives no resting order.
  it('says nothing while the venue holds a stop that closes the position, ours or not', () => {
    const lost = [stop({})];
    expect(lostStop(LONG, lost, OPENED, [restingStop])).toBeNull();
    expect(lostStop(LONG, lost, OPENED, [{ ...restingStop, symbol: 'BTC-PERP' }])?.triggerPrice).toBe('1409.9');
    expect(lostStop(LONG, lost, OPENED, [{ ...restingStop, reduceOnly: false }])?.triggerPrice).toBe('1409.9');
    expect(lostStop(LONG, lost, OPENED, null)).toBeNull();
  });

  it('claims nothing it cannot read: no fills, no time on the stop, or a flat position', () => {
    expect(lostStop(LONG, [stop({})], null, [])).toBeNull();
    expect(lostStop(LONG, [stop({ placedAt: null })], OPENED, [])).toBeNull();
    expect(lostStop({ ...LONG, size: '0' }, [stop({})], OPENED, [])).toBeNull();
    expect(lostStop({ ...LONG, symbol: 'BTC-PERP' }, [stop({ symbol: 'BTC-PERP' })], OPENED, [])).toBeNull();
  });
});

describe('when the open position began', () => {
  it('is the fill that took it from flat, or flipped it', () => {
    const fills = [fill('buy', '0.02', '10:05:00'), fill('sell', '0.05', '10:20:00', '0xflip'), fill('sell', '0.01', '10:30:00')];
    const began = positionStart({ symbol: 'ETH-PERP', side: 'short', size: '0.04' }, fills);
    expect(began).toEqual({ start: Date.parse('2026-12-05T10:20:00.000Z'), orders: new Set(['0xflip']), complete: true });
  });

  it('is the oldest fill read, said incomplete, when the fills do not reach back to flat', () => {
    const began = positionStart(LONG, [fill('buy', '0.01', '10:40:14')]);
    expect(began).toMatchObject({ start: Date.parse('2026-12-05T10:40:14.000Z'), complete: false });
  });
});

// Catches: Exit orders opening on a cancelled stop, with the one that still protects the position under it; a status is a word no type ranks, and the other cases hold one exit.
it('lists the exits that still work before the ended ones, newest first within each', () => {
  const exits = [
    stop({ id: 'old', placedAt: '2026-12-05T10:40:16.000Z' }),
    stop({ id: 'new', placedAt: '2026-12-05T10:42:16.000Z' }),
    stop({ id: 'armed', status: 'armed', placedAt: '2026-12-05T10:41:16.000Z' }),
    stop({ id: 'firing', status: 'triggered', placedAt: '2026-12-05T10:40:20.000Z' }),
  ];
  for (const fills of [OPENED, null])
    expect(ofOpenPosition(LONG, exits, fills).map((p) => p.id)).toEqual(['firing', 'armed', 'new', 'old']);
});
