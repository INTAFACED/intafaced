import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { createDarkWhaleMarkSource } from './whale-mark.js';
import { ALERT_KIND_UNPUBLISHED, AlertKindUnpublishedError, UNPUBLISHED_ALERT_KINDS, type MarkQuote, type MarkSource } from './types.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

function quoteSource(mark: MarkQuote): MarkSource {
  return {
    kind: mark.kind === 'ok' ? 'live' : 'dark',
    async quote() {
      return mark;
    },
  };
}

function harness(mark: MarkQuote, whaleMark: MarkQuote | 'dark' = 'dark') {
  const notifyStore = new MemoryNotifyStore();
  const notify = new NotifyService(notifyStore, { fanoutEnabled: true });
  const whaleMarks = whaleMark === 'dark' ? createDarkWhaleMarkSource() : quoteSource(whaleMark);
  const alerts = new AlertService(new MemoryAlertStore(), quoteSource(mark), notify, whaleMarks, TEST_ALERT_LIMITS);
  return { alerts, notifyStore };
}

describe('AlertService — unpublished kinds named-refuse, never an active live watch', () => {
  it.each([...UNPUBLISHED_ALERT_KINDS])('createUnpublishedKind(%s) throws and stores nothing', async (kind) => {
    const { alerts, notifyStore } = harness({ kind: 'ok', price: '100.5', at: new Date(TEST_NOW_MS) });
    expect(() => alerts.createUnpublishedKind({ kind, userId: 'u1' })).toThrow(AlertKindUnpublishedError);
    try {
      alerts.createUnpublishedKind({ kind, userId: 'u1' });
    } catch (err) {
      expect(err).toBeInstanceOf(AlertKindUnpublishedError);
      expect((err as AlertKindUnpublishedError).code).toBe(ALERT_KIND_UNPUBLISHED);
      expect((err as AlertKindUnpublishedError).alertKind).toBe(kind);
      expect(String(err)).toContain(ALERT_KIND_UNPUBLISHED);
    }
    expect(await alerts.list('u1')).toHaveLength(0);
    expect(await notifyStore.unreadCount('u1')).toBe(0);
  });

  it.each([...UNPUBLISHED_ALERT_KINDS])('evaluateUnpublishedKind(%s) refuses and never fires', async (kind) => {
    const { alerts, notifyStore } = harness({ kind: 'ok', price: '100.5', at: new Date(TEST_NOW_MS) });
    const out = alerts.evaluateUnpublishedKind(kind);
    expect(out).toMatchObject({ kind: 'refuse', code: ALERT_KIND_UNPUBLISHED });
    expect(out.kind).not.toBe('fire');
    expect(await notifyStore.unreadCount('u1')).toBe(0);
    expect(await alerts.list('u1')).toHaveLength(0);
  });
});

describe('AlertService — funding and liquidation_proximity on the sourced mark', () => {
  it.each(['funding', 'liquidation_proximity'] as const)(
    'create %s stores an active watch; live cross fires; dark refuses and never fires',
    async (kind) => {
      const live = harness({ kind: 'ok', price: '100.5', at: new Date(TEST_NOW_MS) });
      const row = await live.alerts.create({
        userId: 'u1',
        marketId: 'BTC-USD',
        kind,
        direction: 'above',
        targetPrice: '100',
      });
      expect(row.kind).toBe(kind);
      expect(row.status).toBe('active');
      expect(row.targetPrice).toBe('100');
      expect(typeof row.targetPrice).toBe('string');

      const fired = await live.alerts.evaluateMarket('BTC-USD');
      expect(fired.results[0]!.outcome.kind).toBe('fire');
      expect(fired.results[0]!.notificationId).toBeTruthy();
      const inbox = await live.notifyStore.list({ userId: 'u1', limit: 10, unreadOnly: false });
      expect(inbox.items[0]!.kind).toBe(`alert.${kind}.crossed`);
      expect(inbox.items[0]!.params).toMatchObject({
        alertKind: kind,
        targetPrice: '100',
        markPrice: '100.5',
      });
      expect((await live.alerts.list('u1'))[0]!.status).toBe('fired');

      const dark = harness({ kind: 'unavailable', reason: 'dark' });
      await dark.alerts.create({
        userId: 'u1',
        marketId: 'BTC-USD',
        kind,
        direction: 'above',
        targetPrice: '100',
      });
      const refused = await dark.alerts.evaluateMarket('BTC-USD');
      expect(refused.results[0]!.outcome).toMatchObject({ kind: 'refuse', code: 'alert.price_unavailable' });
      expect(refused.results[0]!.notificationId).toBeNull();
      expect((await dark.alerts.list('u1'))[0]!.status).toBe('active');
      expect(await dark.notifyStore.unreadCount('u1')).toBe(0);
    },
  );
});

describe('AlertService — fire only when the inbox can receive it', () => {
  it('a reprinted mark spelling does not insert a second inbox row when markFired missed', async () => {
    const notifyStore = new MemoryNotifyStore();
    const alertStore = new (class extends MemoryAlertStore {
      attempts = 0;
      override async markFired(userId: string, id: string, at: Date) {
        this.attempts += 1;
        if (this.attempts === 1) throw new Error('markFired missed');
        return super.markFired(userId, id, at);
      }
    })();
    let price = '100.50';
    const marks: MarkSource = {
      kind: 'live',
      async quote() {
        return { kind: 'ok', price, at: new Date(TEST_NOW_MS) };
      },
    };
    const alerts = new AlertService(
      alertStore,
      marks,
      new NotifyService(notifyStore, { fanoutEnabled: true }),
      undefined,
      TEST_ALERT_LIMITS,
    );
    const row = await alerts.create({
      userId: 'u1',
      marketId: 'BTC-USD',
      direction: 'above',
      targetPrice: '100',
    });

    await expect(alerts.evaluateMarket('BTC-USD')).rejects.toThrow(/markFired missed/);
    expect((await alerts.list('u1'))[0]!.status).toBe('active');
    expect(await notifyStore.unreadCount('u1')).toBe(1);

    price = '100.5';
    const again = await alerts.evaluateMarket('BTC-USD');
    expect(again.results[0]!.outcome.kind).toBe('fire');
    const inbox = await notifyStore.list({ userId: 'u1', limit: 10, unreadOnly: false });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]!.sourceIdempotencyKey).toBe(`${row.id}:once`);
    expect(inbox.items[0]!.params).toMatchObject({ markPrice: '100.50' });
    expect(await notifyStore.unreadCount('u1')).toBe(1);
  });

  it('a one-shot alert retried at a different mark after markFired missed still writes one inbox row (J-charts-desk-10 #5)', async () => {
    const notifyStore = new MemoryNotifyStore();
    const alertStore = new (class extends MemoryAlertStore {
      attempts = 0;
      override async markFired(userId: string, id: string, at: Date) {
        this.attempts += 1;
        if (this.attempts === 1) throw new Error('markFired missed');
        return super.markFired(userId, id, at);
      }
    })();
    let price = '101';
    const marks: MarkSource = {
      kind: 'live',
      async quote() {
        return { kind: 'ok', price, at: new Date(TEST_NOW_MS) };
      },
    };
    const alerts = new AlertService(
      alertStore,
      marks,
      new NotifyService(notifyStore, { fanoutEnabled: true }),
      undefined,
      TEST_ALERT_LIMITS,
    );
    const row = await alerts.create({ userId: 'u1', marketId: 'BTC-USD', direction: 'above', targetPrice: '100' });
    await expect(alerts.evaluateMarket('BTC-USD')).rejects.toThrow(/markFired missed/);
    price = '102';
    expect((await alerts.evaluateMarket('BTC-USD')).results[0]!.outcome.kind).toBe('fire');
    const inbox = await notifyStore.list({ userId: 'u1', limit: 10, unreadOnly: false });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]!.sourceIdempotencyKey).toBe(`${row.id}:once`);
  });
});
