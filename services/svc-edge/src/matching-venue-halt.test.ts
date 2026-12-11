import { describe, expect, it } from 'vitest';
import { isNewOrderTraffic } from './matching-venue-halt.js';




describe('isNewOrderTraffic', () => {
  it('POST place is new; cancel and read are not', () => {
    expect(isNewOrderTraffic('/api/v1/orders', 'POST')).toBe(true);
    expect(isNewOrderTraffic('/api/trade/trpc/orders.create', 'POST')).toBe(true);
    expect(isNewOrderTraffic('/api/trade/trpc/orders.cancel', 'POST')).toBe(false);
    expect(isNewOrderTraffic('/api/v1/orders/8f3c1d2e-0000-4000-8000-000000000001', 'DELETE')).toBe(false);
    expect(isNewOrderTraffic('/api/v1/orders', 'DELETE')).toBe(false);
    expect(isNewOrderTraffic('/api/v1/futures/orders/8f3c1d2e-0000-4000-8000-000000000042', 'DELETE')).toBe(false);
    expect(isNewOrderTraffic('/api/v1/futures/orders', 'POST')).toBe(true);
    expect(isNewOrderTraffic('/api/v1/futures/orders/split', 'POST')).toBe(true);
    expect(isNewOrderTraffic('/api/v1/markets', 'GET')).toBe(false);
    expect(isNewOrderTraffic('/api/pay/trpc/checkout.open', 'POST')).toBe(false);
  });
});

