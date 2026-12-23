import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../venue-api';
import { DEFAULT_CHART_LOOK } from '../../../charts';
import { orderTypeWords } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { entryKindOf, firesNow, kindThatWaits, triggerOf } from '../../venue/waiting-entry';
import { openOrderLines } from './chart-lines';
import { blankDraft, readDraft } from './ticket-draft';
import { futuresVenueCopy } from './venue-copy';

const BREAKOUT: VenueOrder = {
  venueOrderId: '7',
  venueClientOrderId: '0x51',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'market',
  timeInForce: 'IOC',
  price: '46230',
  amount: '0.1',
  filled: '0',
  remaining: '0.1',
  averagePrice: null,
  status: 'open',
  reduceOnly: false,
  locked: '0',
  lockedAsset: 'USDC',
  placedAt: '2026-12-22T00:00:00.000Z',
  origin: 'user',
  trigger: { price: '46000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
} as VenueOrder;
const words = (over: Partial<VenueOrder>) => orderTypeWords(venueCopy.t, { ...BREAKOUT, ...over }, false);

describe('an entry that waits for its price', () => {
  // Catches: a breakout signed as a touch, or the side read the wrong way round, so it fires at once; both roles and both sides are
  // valid orders, and only this table says which one waits.
  it.each([
    ['buy', '46000', 'breakout', 'stop_loss'],
    ['buy', '44000', 'touch', 'take_profit'],
    ['sell', '44000', 'breakout', 'stop_loss'],
    ['sell', '46000', 'touch', 'take_profit'],
  ] as const)('%s at %s with the mark at 45,000 waits as a %s', (side, price, kind, role) => {
    const other = kind === 'breakout' ? 'touch' : 'breakout';
    expect(kindThatWaits(side, price, '45000')).toBe(kind);
    expect([firesNow(side, { kind, price }, '45000'), firesNow(side, { kind: other, price }, '45000')]).toEqual([false, true]);
    expect(firesNow(side, { kind, price }, price)).toBe(true);
    expect(triggerOf({ kind, price })).toEqual({ price, source: 'mark', role });
  });

  // Catches: a trader told a stop guards them when it is an entry that would open more, in the orders list or on the chart; the two
  // share a role and a trigger, and only reduce-only and who placed it tell them apart.
  it('reads as an entry in the list and on the chart, at each end it can come to, and a stop still reads as a stop', () => {
    expect(words({})).toBe('Breakout entry at 46,000: waiting, then at market (mark price)');
    expect(words({ type: 'limit', price: '46010' })).toBe('Breakout entry at 46,000: waiting, then a limit at 46,010 (mark price)');
    expect(words({ status: 'canceled' })).toBe('Breakout entry at 46,000: no longer waiting (mark price)');
    const fired = { ...BREAKOUT.trigger!, state: 'triggered' as const };
    expect(words({ status: 'filled', trigger: fired })).toBe('Breakout entry at 46,000: triggered (mark price)');
    expect(words({ status: 'canceled', trigger: fired, cancelReason: 'margin' })).toBe(
      'Breakout entry at 46,000: triggered, cancelled because margin was short',
    );
    expect(words({ status: 'rejected', trigger: { ...fired, state: 'failed', failure: 'no margin' }, cancelReason: 'margin' })).toBe(
      'Breakout entry at 46,000: triggered, refused because margin was short',
    );
    const [line] = openOrderLines('BTC-PERP', undefined, [BREAKOUT], DEFAULT_CHART_LOOK, futuresVenueCopy.t);
    expect(line).toMatchObject({ price: '46000', title: 'Breakout entry buy 0.1' });
    expect(line?.tone).toBeUndefined();
    expect(entryKindOf({ ...BREAKOUT, reduceOnly: true })).toBeNull();
    expect(entryKindOf({ ...BREAKOUT, origin: 'stop' })).toBeNull();
    expect(words({ reduceOnly: true, origin: 'stop' })).toBe('Stop loss at 46,000: armed (mark price)');
  });

  // Catches: a deploy that empties the half-typed ticket of everyone on the page, or opens it as an entry; the kept text is JSON an
  // older build wrote, so no type sees the missing fields.
  it('a ticket kept by the build before this one opens as it was', () => {
    const { entersOn: _kind, triggerPrice: _price, ...old } = { ...blankDraft('limit', 'USDC'), size: '0.5' };
    const store = { getItem: () => JSON.stringify([['v:BTC-PERP', old]]), setItem: () => {} };
    expect(readDraft('0xOwner', 'v:BTC-PERP', store)).toEqual({ ...old, entersOn: null, triggerPrice: '' });
  });
});
