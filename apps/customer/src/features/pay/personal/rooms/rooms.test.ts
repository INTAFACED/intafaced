import { describe, expect, it } from 'vitest';
import { findRoom } from '../../../../app/navigation';

// One sample address per room. The ids are TEST values.

describe('personal Pay rooms (PP-order-02)', () => {
  it('keeps the merchant rooms: no personal address shadows a business one', () => {
    for (const path of ['/pay/disputes', '/pay/limits', '/pay/settings', '/pay/invoices/inv-1', '/pay/payments/p1', '/pay/links/l1']) {
      const row = findRoom(path);
      expect(row?.screen, path).toBeUndefined();
      expect(row?.business, path).toBe(true);
    }
  });
});
