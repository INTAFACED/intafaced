import { describe, expect, it } from 'vitest';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { afterFill, coverNow, coverSince, type AfterFill, type PlannedOrder, type SentOrder } from './stop-cover';

const held = (side: 'long' | 'short', size: string) => ({ symbol: 'BTC-PERP', side, size }) as VenuePosition;
const at = (price: string, over: Partial<NonNullable<VenueOrder['trigger']>> = {}) =>
  ({ price, role: 'stop_loss', state: 'waiting', source: 'mark', triggeredAt: null, failure: null, ...over }) as VenueOrder['trigger'];
const stop = (side: 'buy' | 'sell', price: string, remaining: string, over: Partial<VenueOrder> = {}) =>
  ({
    symbol: 'BTC-PERP',
    side,
    status: 'open',
    reduceOnly: true,
    amount: remaining,
    remaining,
    trigger: at(price),
    ...over,
  }) as VenueOrder;
const kept = (side: 'buy' | 'sell', quantity: string, over: Partial<ProtectionView> = {}) =>
  ({
    id: 'p1',
    symbol: 'BTC-PERP',
    side,
    role: 'stop_loss',
    status: 'armed',
    restsOn: 'engine',
    triggerPrice: null,
    currentTrigger: null,
    quantity,
    ...over,
  }) as ProtectionView;
const reads = (orders: VenueOrder[] | null, protections: ProtectionView[] | null = []) => ({ orders, protections });
const order = (side: 'buy' | 'sell', size: string, over: Partial<PlannedOrder> = {}): PlannedOrder => ({
  symbol: 'BTC-PERP',
  side,
  size,
  reduceOnly: false,
  withStop: false,
  ...over,
});
const LONG = held('long', '0.25');
const FULL = stop('sell', '55000', '0.25');

describe('how much of what is held has a stop', () => {
  // Catches: "Stop" read as if it covered everything held, or an order that guards nothing here counted as a stop; every wrong count is a well-formed size, and the table's test holds one stop per position.
  it.each<[string, VenuePosition, VenueOrder[], ProtectionView[], { covers: string; bare: string; stops: number }]>([
    ['one stop on part of it', held('long', '0.26'), [stop('sell', '55000', '0.01')], [], { covers: '0.01', bare: '0.25', stops: 1 }],
    [
      'two stops of one size at one price are two stops',
      held('long', '0.26'),
      [stop('sell', '55000', '0.01'), stop('sell', '55000', '0.01')],
      [],
      { covers: '0.02', bare: '0.24', stops: 2 },
    ],
    [
      'stops for the other side, targets, stop entries, spent stops and other markets cover nothing',
      LONG,
      [
        stop('sell', '55000', '0.1'),
        stop('buy', '61000', '0.25'),
        stop('sell', '70000', '0.25', { trigger: at('70000', { role: 'take_profit' }) }),
        stop('sell', '56000', '0.25', { reduceOnly: false }),
        stop('sell', '56000', '0.25', { trigger: at('56000', { state: 'triggered' }) }),
        stop('sell', '56000', '0.25', { symbol: 'ETH-PERP' }),
      ],
      [kept('buy', '0.25'), kept('sell', '0.25', { status: 'cancelled' })],
      { covers: '0.1', bare: '0.15', stops: 1 },
    ],
    [
      'a stop that waits for its own entry guards nothing yet',
      LONG,
      [stop('sell', '55000', '0.25', { waitsForEntry: true })],
      [],
      { covers: '0', bare: '0.25', stops: 0 },
    ],
    ['stops larger than the position cover all of it and no more', LONG, [FULL, FULL], [], { covers: '0.25', bare: '0', stops: 2 }],
    ['a stop our engine holds counts, with no price yet too', LONG, [], [kept('sell', '0.2')], { covers: '0.2', bare: '0.05', stops: 1 }],
    ['a short is covered by stops that buy', held('short', '3'), [stop('buy', '61000', '1')], [], { covers: '1', bare: '2', stops: 1 }],
  ])('%s', (_, position, orders, protections, said) => {
    expect(coverNow(position, reads(orders, protections))).toEqual({ kind: 'held', side: position.side, holds: position.size, ...said });
  });

  // Catches: a list that didn't load, or a stop whose size the venue left at 0, shown as "no stop" or as a whole one; null and [] and "0" all pass the types.
  it('is unknown while an answer that could change it is missing', () => {
    const part = [stop('sell', '55000', '0.1')];
    expect(coverNow('unread', reads([FULL]))).toEqual({ kind: 'unknown' });
    expect(coverNow(LONG, reads(null))).toEqual({ kind: 'unknown' });
    expect(coverNow(LONG, reads([], null))).toEqual({ kind: 'unknown' });
    expect(coverNow(LONG, reads(part, null))).toEqual({ kind: 'unknown' });
    expect(coverNow(LONG, reads([stop('sell', '55000', '0')]))).toEqual({ kind: 'unknown' });
    expect(coverNow(LONG, reads([FULL], null))).toMatchObject({ covers: '0.25', bare: '0' });
    expect(coverNow('none', reads(null, null))).toEqual({ kind: 'flat' });
  });
});

describe('what an order leaves held, and how much of it has a stop', () => {
  const holds = (side: 'long' | 'short', size: string, [already, fresh, bare]: readonly (string | null)[]) =>
    ({ kind: 'held', side, holds: size, already, fresh, bare }) as AfterFill;

  // Catches: the review promising cover the fill won't leave, as when the new stop is read as covering the old size or a stop for the side just closed still counts; each figure is a valid size and no other test joins an order with what is held.
  it.each<[string, PlannedOrder, VenuePosition | 'none', VenueOrder[], AfterFill]>([
    [
      'an add with a stop, on a long with none',
      order('buy', '0.01', { withStop: true }),
      LONG,
      [],
      holds('long', '0.26', ['0', '0.01', '0.25']),
    ],
    [
      'an add with a stop, on a long with a full one',
      order('buy', '0.01', { withStop: true }),
      LONG,
      [FULL],
      holds('long', '0.26', ['0.25', '0.01', '0']),
    ],
    ['an add without one, on a long with a full one', order('buy', '0.01'), LONG, [FULL], holds('long', '0.26', ['0.25', null, '0.01'])],
    ['a first order with a stop', order('sell', '0.4', { withStop: true }), 'none', [], holds('short', '0.4', ['0', '0.4', '0'])],
    [
      'a reduce keeps the old stop, now larger than the rest',
      order('sell', '0.1'),
      LONG,
      [FULL],
      holds('long', '0.15', ['0.15', null, '0']),
    ],
    [
      'a stop sent with a reduce would close the other side, so it covers nothing',
      order('sell', '0.1', { withStop: true }),
      LONG,
      [],
      holds('long', '0.15', ['0', '0', '0.15']),
    ],
    [
      'a flip leaves the old stop behind and the new one covers only what is left',
      order('sell', '0.3', { withStop: true }),
      LONG,
      [FULL],
      holds('short', '0.05', ['0', '0.05', '0']),
    ],
    ['an exact close', order('sell', '0.25'), LONG, [FULL], { kind: 'flat' }],
    ['a reduce-only order larger than the position closes it', order('sell', '9', { reduceOnly: true }), LONG, [FULL], { kind: 'flat' }],
    [
      'a reduce-only order never adds',
      order('buy', '1', { reduceOnly: true, withStop: true }),
      LONG,
      [],
      holds('long', '0.25', ['0', null, '0.25']),
    ],
    ['a reduce-only order opens nothing', order('buy', '1', { reduceOnly: true }), 'none', [], { kind: 'flat' }],
  ])('%s', (_, planned, position, orders, said) => {
    expect(afterFill(planned, position, reads(orders))).toEqual(said);
  });

  // Catches: a review that says "0.25 without a stop" while the stops are still being read, or claims a size while the position is; both are valid answers to the types.
  it('claims only what the reads settle', () => {
    const add = order('buy', '0.01', { withStop: true });
    expect(afterFill(add, 'unread', reads([FULL]))).toEqual({ kind: 'unknown' });
    expect(afterFill(add, LONG, reads(null))).toEqual(holds('long', '0.26', [null, '0.01', null]));
    expect(afterFill(add, 'none', reads(null, null))).toEqual(holds('long', '0.01', [null, '0.01', '0']));
  });
});

describe('what is covered once an order was answered', () => {
  const AT = '2026-12-22T10:00:00.000Z';
  const LATER = '2026-12-22T10:00:11.000Z';
  const sent = (over: Partial<SentOrder> = {}): SentOrder => ({
    symbol: 'BTC-PERP',
    side: 'buy',
    filled: '0.01',
    was: LONG,
    stop: { price: '55000', rested: '0' },
    asOf: AT,
    ...over,
  });
  const seen = (positions: string | null = AT, orders: string | null = positions) => ({ positions, orders });
  const NEW = stop('sell', '55000.0', '0.01');
  const now = held('long', '0.26');

  // Catches: "Stop covers 0.01 of 0.25" or "No stop on 0.26" said in the second between the fill and the list that shows it, the moment a trader decides whether to act; both reads are valid on their own.
  it('waits until the position and the stop show what the venue answered', () => {
    const part = { kind: 'held', side: 'long', holds: '0.26', covers: '0.01', bare: '0.25', stops: 1 };
    expect(coverSince(sent(), LONG, reads([]), seen())).toBe('checking');
    expect(coverSince(sent(), LONG, reads([NEW]), seen())).toBe('checking');
    expect(coverSince(sent(), now, reads([]), seen())).toBe('checking');
    expect(coverSince(sent(), 'unread', reads(null), seen(null))).toBe('checking');
    expect(coverSince(sent(), now, reads([NEW]), seen())).toEqual(part);
    const again = sent({ stop: { price: '55000', rested: '0.01' }, was: now });
    expect(coverSince(again, held('long', '0.27'), reads([NEW]), seen())).toBe('checking');
    expect(coverSince(again, held('long', '0.27'), reads([NEW, NEW]), seen())).toMatchObject({ covers: '0.02', bare: '0.25' });
  });

  // Catches: a receipt that checks forever after a second fill or a stop moved elsewhere, or that keeps the figure it hoped for; nothing in the types says how long to wait.
  it('says what the venue holds once both reads are clearly newer', () => {
    expect(coverSince(sent(), held('long', '0.3'), reads([]), seen(LATER))).toMatchObject({ holds: '0.3', covers: '0' });
    expect(coverSince(sent(), held('long', '0.3'), reads([]), seen(LATER, AT))).toBe('checking');
    expect(coverSince(sent(), held('long', '0.3'), reads(null), seen(LATER, LATER))).toEqual({ kind: 'unknown' });
  });

  // Catches: a flip, a close or a fill with no stop never settling because only additions were thought of; each is one more value of the same two fields.
  it('settles a flip, a close and an order that carried no stop', () => {
    const plain = { stop: null } as const;
    expect(coverSince(sent({ side: 'sell', filled: '0.3', ...plain }), held('short', '0.05'), reads([FULL]), seen())).toMatchObject({
      side: 'short',
      covers: '0',
      bare: '0.05',
    });
    expect(coverSince(sent({ side: 'sell', filled: '0.25', ...plain }), 'none', reads([]), seen())).toEqual({ kind: 'flat' });
    expect(coverSince(sent({ filled: '0.004', ...plain }), held('long', '0.254'), reads([]), seen())).toMatchObject({ bare: '0.254' });
  });
});
