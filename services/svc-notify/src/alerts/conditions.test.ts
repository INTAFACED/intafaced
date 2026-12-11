/**
 * C-alerts-scan-01: conditions, expiry, name and message.
 *
 * A crossing watch fires only on a change of side seen between two sweeps; a level watch fires whenever the mark is past the
 * target. An expiry and a text length are owner settings: blank refuses, never defaults.
 */

import { describe, expect, it } from 'vitest';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService, type AlertLimits } from './service.js';
import { MemoryAlertStore } from './store.js';
import type { MarkSource } from './types.js';

const NOW = new Date('2026-10-20T12:00:00Z');
const LIMITS: AlertLimits = {
  maxExpiryDays: 30,
  textMaxLength: 40,
  maxConditions: null,
  triggerLogDays: null,
  maxActivePrice: 20,
  repeatFrequencies: [],
  burstWindowMinutes: null,
  burstMaxTriggers: null,
};

function rig(limits: AlertLimits = LIMITS) {
  let price = '90';
  const marks: MarkSource = { kind: 'live', quote: async (_market, at) => ({ kind: 'ok', price, at: at ?? new Date() }) };
  const notifyStore = new MemoryNotifyStore();
  const notify = new NotifyService(notifyStore, { fanoutEnabled: true });
  const alerts = new AlertService(new MemoryAlertStore(), marks, notify, undefined, limits);
  return {
    alerts,
    notifyStore,
    setMark: (p: string) => {
      price = p;
    },
  };
}

describe('message', () => {
  it('an alert with neither keeps the stock copy: the market and the time it fired (J-charts-desk-10 #5)', async () => {
    const { alerts, setMark, notifyStore } = rig();
    setMark('101');
    await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'above', targetPrice: '100' });
    await alerts.evaluateDueAlerts(NOW);
    const inbox = await notifyStore.list({ userId: 'u1', limit: 10, unreadOnly: false });
    expect(inbox.items[0]).toMatchObject({ titleKey: 'notify.alert.price.crossed.title', bodyKey: 'notify.alert.price.fired.body' });
    expect(inbox.items[0]!.params).toMatchObject({ market: 'BTC-USD', firedAt: expect.stringMatching(/ UTC$/) });
  });
});
