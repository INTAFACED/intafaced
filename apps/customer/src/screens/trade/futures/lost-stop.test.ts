import { describe, expect, it } from 'vitest';
import type { ProtectionView, VenueFill } from '../../../features/trade/venue-api';
import { lostStop, positionStart } from './lost-stop';

// From the beta report: a long of 0.03 opened at 10:40:14 UTC with a stop at 1,409.9; that stop was
// cancelled and no other placed, so the long stayed open with no stop and the desk said nothing.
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

describe('a stop the open position lost', () => {
  it('names the stop cancelled while the position stayed open, with none armed', () => {
    expect(lostStop(LONG, [stop({})], OPENED)?.triggerPrice).toBe('1409.9');
  });

  it('names the newest one when several were cancelled', () => {
    const older = stop({ id: 'a', triggerPrice: '1400', placedAt: '2026-12-05T10:40:16.000Z' });
    const newer = stop({ id: 'b', triggerPrice: '1402.5', placedAt: '2026-12-05T10:41:00.000Z' });
    expect(lostStop(LONG, [newer, older], OPENED)?.id).toBe('b');
  });

  it('says nothing while a stop is armed or firing on the closing side (a move that worked)', () => {
    expect(lostStop(LONG, [stop({}), stop({ id: 'n', status: 'armed', triggerPrice: '1402.5' })], OPENED)).toBeNull();
    expect(lostStop(LONG, [stop({}), stop({ id: 'n', status: 'triggered' })], OPENED)).toBeNull();
  });

  it('still warns when only a target or an opening-side stop is armed', () => {
    const target = stop({ id: 't', role: 'take_profit', kind: 'take_profit', status: 'armed' });
    const wrongSide = stop({ id: 'w', side: 'buy', status: 'armed' });
    expect(lostStop(LONG, [stop({}), target, wrongSide], OPENED)?.id).toBe('protection:0xabc:stop_loss:s1');
  });

  it('counts no stop the venue ended with a position or a filled pair', () => {
    expect(lostStop(LONG, [stop({ cancelReason: 'position_closed' })], OPENED)).toBeNull();
    expect(lostStop(LONG, [stop({ cancelReason: 'linked' })], OPENED)).toBeNull();
    expect(lostStop(LONG, [stop({ cancelReason: 'margin' })], OPENED)?.cancelReason).toBe('margin');
  });

  it('counts no stop an earlier position had', () => {
    // A long closed at 10:20, then this one opened at 10:40 with no stop: the 10:10 stop was the earlier one's.
    const fills = [fill('buy', '0.02', '10:05:00'), fill('sell', '0.02', '10:20:00'), ...OPENED];
    expect(lostStop(LONG, [stop({ placedAt: '2026-12-05T10:10:00.000Z' })], fills)).toBeNull();
  });

  it('counts a stop attached to the order that opened it, placed before its fill', () => {
    const attached = stop({ parentClientOrderId: '0xentry', placedAt: '2026-12-05T10:40:13.000Z' });
    expect(lostStop(LONG, [attached], OPENED)?.parentClientOrderId).toBe('0xentry');
    expect(lostStop(LONG, [stop({ placedAt: '2026-12-05T10:40:13.000Z' })], OPENED)).toBeNull();
  });

  it('claims nothing it cannot read: no fills, no time on the stop, or a flat position', () => {
    expect(lostStop(LONG, [stop({})], null)).toBeNull();
    expect(lostStop(LONG, [stop({ placedAt: null })], OPENED)).toBeNull();
    expect(lostStop({ ...LONG, size: '0' }, [stop({})], OPENED)).toBeNull();
    expect(lostStop({ ...LONG, symbol: 'BTC-PERP' }, [stop({ symbol: 'BTC-PERP' })], OPENED)).toBeNull();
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
