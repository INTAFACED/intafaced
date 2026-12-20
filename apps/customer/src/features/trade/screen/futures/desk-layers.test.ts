import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../venue-api';
import { nowOf } from './desk-layers';

const read = <T>(data: T | null, failure: unknown = null) => ({ data, failure, reload: () => undefined, live: false }) as never;
const answered = (value: VenueOrder[]) => read({ value, asOf: '2026-12-20T13:40:00Z' });

describe('nowOf (J-derivatives-32 #1)', () => {
  it('keeps an empty open-orders read apart from one not answered yet and one that failed or went stale', () => {
    const base = { positions: answered([]), fills: answered([]) };
    expect(nowOf({ ...base, openOrders: answered([]) }).ordersRead).toBe('answered');
    expect(nowOf({ ...base, openOrders: read(null) }).ordersRead).toBe('waiting');
    expect(nowOf({ ...base, openOrders: read(null, { ok: false, reason: 'unreachable', code: 'stale', message: '' }) }).ordersRead).toBe(
      'failed',
    );
    expect(nowOf({ ...base, openOrders: read(null) }).orders).toEqual([]);
  });
});
