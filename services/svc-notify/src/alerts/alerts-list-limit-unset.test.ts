import { describe, expect, it } from 'vitest';
import { NotifyAlertsListLimitUnsetError, NOTIFY_ALERTS_LIST_LIMIT_UNSET, assertNotifyAlertsListLimit } from './service.js';
import { MemoryAlertStore } from './store.js';

describe('assertNotifyAlertsListLimit', () => {
  it('refuses blank / NaN / 0 — never invents 20', () => {
    expect(() => assertNotifyAlertsListLimit(undefined)).toThrow(NotifyAlertsListLimitUnsetError);
    expect(() => assertNotifyAlertsListLimit(null)).toThrow(NotifyAlertsListLimitUnsetError);
    expect(() => assertNotifyAlertsListLimit(Number.NaN)).toThrow(NotifyAlertsListLimitUnsetError);
    expect(() => assertNotifyAlertsListLimit(0)).toThrow(NotifyAlertsListLimitUnsetError);
    try {
      assertNotifyAlertsListLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(NotifyAlertsListLimitUnsetError);
      expect((e as NotifyAlertsListLimitUnsetError).code).toBe(NOTIFY_ALERTS_LIST_LIMIT_UNSET);
      expect((e as NotifyAlertsListLimitUnsetError).message).toBe(NOTIFY_ALERTS_LIST_LIMIT_UNSET);
      expect((e as NotifyAlertsListLimitUnsetError).message).not.toMatch(/20-row|default 20/i);
    }
  });
});

describe('MemoryAlertStore.list pages when limit is set', () => {
  it('explicit 1 does not dump both watches', async () => {
    const store = new MemoryAlertStore();
    await store.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'above', targetPrice: '100' });
    await store.create({ userId: 'u1', marketId: 'ETH-USD', direction: 'below', targetPrice: '200' });
    expect(await store.list('u1')).toHaveLength(2);
    expect(await store.list('u1', 1)).toHaveLength(1);
  });
});
