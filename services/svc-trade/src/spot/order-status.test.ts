import { describe, expect, it } from 'vitest';
import { orderStatusEnum } from '../db/schema.js';
import {
  CLOSE_EVENT,
  ORDER_STATUSES,
  SPOT_ORDER_EVENTS,
  decideSpotOrder,
  spotOrderMove,
  startSpotOrder,
  type OrderStatus,
  type SpotOrderEvent,
} from './order-status.js';

/**
 * Every move the house spot order makes, written out once more by hand from the write sites it replaced
 * (holds.ts, order-change.ts, order-place.ts, buyback.ts, fills.ts, engine-ledger-reconcile.ts). Every pair not
 * listed must be refused.
 */
const MOVES: ReadonlyArray<readonly [OrderStatus, SpotOrderEvent, OrderStatus]> = [
  ['pending', 'hold_reply_lost', 'hold_unknown'],
  ['pending', 'hold_booked', 'open'],
  ['hold_unknown', 'hold_booked', 'open'],
  ['open', 'amend_landed', 'open'],
  ['recovery_required', 'amend_landed', 'open'],
  ['pending', 'recovery_needed', 'recovery_required'],
  ['open', 'recovery_needed', 'recovery_required'],
  ['recovery_required', 'recovery_needed', 'recovery_required'],
  ['pending', 'hold_mismatch', 'recovery_required'],
  ['hold_unknown', 'hold_mismatch', 'recovery_required'],
  ...(['pending', 'open', 'recovery_required'] as const).flatMap((from) => [
    [from, 'fill', 'filled'] as const,
    [from, 'cancel', 'cancelled'] as const,
    [from, 'expire', 'expired'] as const,
    [from, 'reject', 'rejected'] as const,
    [from, 'close_fully_filled', 'filled'] as const,
  ]),
  ['hold_unknown', 'close_fully_filled', 'filled'],
  ['hold_unknown', 'booked_hold_refused', 'rejected'],
  ['hold_unknown', 'hold_absent_past_bound', 'cancelled'],
];

const expected = (status: OrderStatus, event: SpotOrderEvent): OrderStatus | null =>
  MOVES.find(([from, on]) => from === status && on === event)?.[2] ?? null;

describe('decideSpotOrder', () => {
  const pairs = ORDER_STATUSES.flatMap((status) => SPOT_ORDER_EVENTS.map((event) => [status, event] as const));

  it.each(pairs)('%s on %s', (status, event) => {
    expect(decideSpotOrder(status, event)).toBe(expected(status, event));
  });

  it('covers every status × event pair, and every listed move is a real pair', () => {
    expect(pairs).toHaveLength(ORDER_STATUSES.length * SPOT_ORDER_EVENTS.length);
    for (const [from, on] of MOVES) {
      expect(ORDER_STATUSES).toContain(from);
      expect(SPOT_ORDER_EVENTS).toContain(on);
    }
  });

  it('moves nothing out of a final status', () => {
    for (const status of ['filled', 'cancelled', 'rejected', 'expired'] as const) {
      for (const event of SPOT_ORDER_EVENTS) expect(decideSpotOrder(status, event)).toBeNull();
    }
  });

  it('records a fully filled close as filled from every status a close accepts', () => {
    const closes = [...Object.values(CLOSE_EVENT), 'booked_hold_refused'] as const;
    for (const status of ORDER_STATUSES) {
      if (closes.some((event) => decideSpotOrder(status, event) !== null)) {
        expect(decideSpotOrder(status, 'close_fully_filled')).toBe('filled');
      }
    }
  });
});

describe('spotOrderMove', () => {
  it('answers the one status every guarded "from" moves to', () => {
    expect(spotOrderMove('hold_booked', ['pending', 'hold_unknown'])).toBe('open');
    expect(spotOrderMove('recovery_needed', ['pending', 'open', 'recovery_required'])).toBe('recovery_required');
  });

  it('throws before the write when a guarded status refuses the event', () => {
    expect(() => spotOrderMove('hold_booked', ['pending', 'open'])).toThrow(/hold_booked/);
    expect(() => spotOrderMove('cancel', ['filled'])).toThrow();
  });
});

describe('the one status list', () => {
  it('is the trade.order_status enum, in order', () => {
    expect(orderStatusEnum.enumValues).toEqual([...ORDER_STATUSES]);
  });

  it('starts a live order pending and a hold-less row open', () => {
    expect(startSpotOrder('live')).toBe('pending');
    expect(startSpotOrder('paper')).toBe('open');
    expect(startSpotOrder('house_maker')).toBe('open');
  });
});
