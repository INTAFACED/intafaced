import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { isMerchantArea } from './model';

describe('portal chrome', () => {
  it('tells portal pages from the rest of the app', () => {
    expect(isMerchantArea('/pay/payments/abc')).toBe(true);
    // Without a token this is the merchant's checkout settings; a payer's link carries one (see chrome/model.ts).
    expect(isMerchantArea('/pay/checkout')).toBe(true);
    expect(isMerchantArea('/pay/send')).toBe(false);
    expect(isMerchantArea('/pay/anything-else')).toBe(true);
    // The personal rooms (PP-order-02) keep the personal frame; the business rooms next to them keep the merchant one.
    for (const path of [
      '/pay/scheduled',
      '/pay/contacts',
      '/pay/contacts/groups/g1',
      '/pay/contacts/pools/p1',
      '/pay/fees',
      '/pay/preferences',
      '/pay/scan',
      '/pay/cases',
      '/pay/cases/c1',
      '/pay/send/limits',
      '/pay/request/r1',
      '/pay/history/t1',
      '/pay/claim/tok',
      '/pay/l/l1',
      '/pay/bills/invoices/i1',
    ])
      expect(isMerchantArea(path), path).toBe(false);
    for (const path of ['/pay/limits', '/pay/disputes', '/pay/settings', '/pay/invoices/i1', '/pay/links/l1'])
      expect(isMerchantArea(path), path).toBe(true);
    expect(isMerchantArea('/home')).toBe(false);
  });
});
