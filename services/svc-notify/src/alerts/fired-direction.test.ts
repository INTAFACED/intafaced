/**
 * A fired alert's text names the side the mark that set it off is on. A `crossing` alert stores `above` as a placeholder
 * direction, and a fall through its level must not read "crossed above 53576 (mark 53495)".
 */

import { describe, expect, it } from 'vitest';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import type { MarkSource } from './types.js';

const NOW = new Date('2026-12-04T02:03:45Z');

function rig(start: string) {
  let price = start;
  const marks: MarkSource = { kind: 'live', quote: async (_m, at) => ({ kind: 'ok', price, at: at ?? new Date() }) };
  const notifyStore = new MemoryNotifyStore();
  const alerts = new AlertService(
    new MemoryAlertStore(),
    marks,
    new NotifyService(notifyStore, { fanoutEnabled: true }),
    undefined,
    TEST_ALERT_LIMITS,
  );
  const fired = async () =>
    (await notifyStore.list({ userId: 'u1', limit: 10, unreadOnly: false })).items.filter((r) => r.kind === 'alert.price.crossed');
  return { alerts, fired, mark: (next: string) => void (price = next) };
}

describe('a fired alert names the side the mark crossed to', () => {
  it('a crossing alert that fires on a fall says below, with the mark that fired it', async () => {
    const { alerts, fired, mark } = rig('53600');
    await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'above', targetPrice: '53576', condition: 'crossing' }, NOW);
    await alerts.evaluateDueAlerts(NOW); // first sight: at or above
    mark('53495');
    expect((await alerts.evaluateDueAlerts(NOW)).fired).toBe(1);
    const [row] = await fired();
    expect(row!.params).toMatchObject({ direction: 'below', targetPrice: '53576', markPrice: '53495' });
  });

  it('a crossing alert that fires on a rise says above', async () => {
    const { alerts, fired, mark } = rig('53495');
    await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'above', targetPrice: '53576', condition: 'crossing' }, NOW);
    await alerts.evaluateDueAlerts(NOW);
    mark('53590');
    expect((await alerts.evaluateDueAlerts(NOW)).fired).toBe(1);
    expect((await fired())[0]!.params).toMatchObject({ direction: 'above', markPrice: '53590' });
  });

  it('a level alert below its target says below', async () => {
    const { alerts, fired } = rig('90');
    await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'below', targetPrice: '100', condition: 'less_than' }, NOW);
    expect((await alerts.evaluateDueAlerts(NOW)).fired).toBe(1);
    expect((await fired())[0]!.params).toMatchObject({ direction: 'below', markPrice: '90' });
  });

  it('a below alert fired with the mark exactly at its level says below', async () => {
    const { alerts, fired } = rig('100');
    await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'below', targetPrice: '100', condition: 'less_than' }, NOW);
    expect((await alerts.evaluateDueAlerts(NOW)).fired).toBe(1);
    expect((await fired())[0]!.params).toMatchObject({ direction: 'below', markPrice: '100' });
  });
});
