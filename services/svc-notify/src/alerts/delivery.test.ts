import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { NotificationChannel, OutboundMessage } from '../channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from '../channels/gateway.js';
import { ChannelRegistry } from '../channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from '../channel-store.js';
import { NotificationDispatcher } from '../dispatch.js';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { MemoryAlertTriggerLog, type AlertTriggerLog } from './trigger-log.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import type { MarkSource } from './types.js';
import { MemoryAlertWebhookStore, type AlertWebhookPolicy, type Resolve } from './webhook.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = '11111111-1111-4111-8111-111111111111';
const BTC = '22222222-2222-4222-8222-222222222222';
const publicHost: Resolve = async () => [{ address: '93.184.216.34', family: 4 }];
const POLICY: AlertWebhookPolicy = { ports: [443], retrySeconds: [5], testLoopback: false, timeoutMs: 1000 };

function marks(price: string | { price: string }): MarkSource {
  return {
    kind: 'live',
    async quote() {
      return { kind: 'ok', price: typeof price === 'string' ? price : price.price, at: new Date(TEST_NOW_MS) };
    },
    async marketIdsBySymbol() {
      return new Map([['BTC/USDT', BTC]]);
    },
  };
}

class SentEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  async deliver(req: OutboundMessage) {
    this.sent.push(req);
    return { reference: `ref-${this.sent.length}` };
  }
}

async function harness(
  opts: {
    email?: NotificationChannel;
    inapp?: NotificationChannel;
    confirmedEmail?: boolean;
    price?: string | { price: string };
    triggerLog?: AlertTriggerLog;
  } = {},
) {
  const registry = new ChannelRegistry([
    opts.inapp ?? new InAppChannel(),
    opts.email ?? new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']),
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const targets = new MemoryTargetStore();
  if (opts.confirmedEmail) {
    await targets.upsert({
      userId: USER,
      channel: 'email',
      address: 'person@example.test',
      locale: 'en',
      verifyTokenHash: 'h',
      verifyExpiresAt: new Date(TEST_NOW_MS + 60_000),
    });
    await targets.markVerified(USER, 'email', 'h', new Date(TEST_NOW_MS));
  }
  const deliveries = new MemoryDeliveryStore();
  const store = new MemoryNotifyStore();
  const dispatcher = new NotificationDispatcher(registry, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true });
  const notify = new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels: registry, dispatcher });
  const webhooks = new MemoryAlertWebhookStore();
  const alertStore = new MemoryAlertStore();
  const alerts = new AlertService(
    alertStore,
    marks(opts.price ?? '101'),
    notify,
    undefined,
    { ...TEST_ALERT_LIMITS, triggerLogDays: 7 },
    opts.triggerLog,
    {
      webhooks,
      policy: POLICY,
      resolve: publicHost,
    },
  );
  return { alerts, alertStore, deliveries, webhooks, notify };
}

const rule = { userId: USER, marketId: BTC, direction: 'above' as const, targetPrice: '100' };

describe('per-alert channels', () => {
  it('a one-shot alert whose email failed transiently stays active, so the next sweep sends it; one trigger, one email', async () => {
    const { ChannelDeliveryError } = await import('../channels/channel.js');
    class RetryEmail extends SentEmail {
      attempts = 0;
      override async deliver(message: OutboundMessage) {
        if (++this.attempts === 1) {
          throw new ChannelDeliveryError('email', 'TEST gateway unavailable', { retryable: true, status: 503 });
        }
        return super.deliver(message);
      }
    }
    const email = new RetryEmail();
    const h = await harness({ email, confirmedEmail: true });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    await h.alerts.evaluateDueAlerts();
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('active');
    await h.alerts.evaluateDueAlerts();
    const { triggers } = await h.alerts.triggers(USER, { limit: 10 });
    expect(triggers).toHaveLength(1);
    expect(await h.deliveries.listForNotification(triggers[0]!.notificationId!)).toContainEqual(
      expect.objectContaining({ channel: 'email', status: 'accepted', attempts: 2 }),
    );
    expect(email.sent).toHaveLength(1);
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('fired');
  });

  it('a one-shot alert whose email failed transiently is sent on the next sweep even when the mark has fallen back below the level (#11712)', async () => {
    const { ChannelDeliveryError } = await import('../channels/channel.js');
    class RetryEmail extends SentEmail {
      attempts = 0;
      override async deliver(message: OutboundMessage) {
        if (++this.attempts === 1) {
          throw new ChannelDeliveryError('email', 'TEST gateway unavailable', { retryable: true, status: 503 });
        }
        return super.deliver(message);
      }
    }
    const email = new RetryEmail();
    const mark = { price: '101' };
    const h = await harness({ email, confirmedEmail: true, price: mark });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    await h.alerts.evaluateDueAlerts();
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('active');
    expect(email.sent).toHaveLength(0);
    mark.price = '99';
    await h.alerts.evaluateDueAlerts();
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.body).toMatch(/^BTC\/USDT crossed above 100 \(mark 101\)/);
    const { triggers } = await h.alerts.triggers(USER, { limit: 10 });
    expect(triggers).toHaveLength(1);
    expect(await h.deliveries.listForNotification(triggers[0]!.notificationId!)).toContainEqual(
      expect.objectContaining({ channel: 'email', status: 'accepted', attempts: 2 }),
    );
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('fired');
    mark.price = '102';
    await h.alerts.evaluateDueAlerts();
    expect(email.sent).toHaveLength(1);
  });

  it('a one-shot alert cancelled while its email waits on a retry is never sent, by a sweep or a check now (#11712)', async () => {
    const { ChannelDeliveryError } = await import('../channels/channel.js');
    class RetryEmail extends SentEmail {
      attempts = 0;
      override async deliver(message: OutboundMessage) {
        if (++this.attempts === 1) {
          throw new ChannelDeliveryError('email', 'TEST gateway unavailable', { retryable: true, status: 503 });
        }
        return super.deliver(message);
      }
    }
    const email = new RetryEmail();
    const mark = { price: '101' };
    const h = await harness({ email, confirmedEmail: true, price: mark });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    await h.alerts.evaluateDueAlerts();
    await h.alerts.cancel(USER, alert.id);
    mark.price = '99';
    await h.alerts.evaluateDueAlerts();
    await h.alerts.evaluateAlert(USER, alert.id);
    expect(email.attempts).toBe(1);
    expect(email.sent).toHaveLength(0);
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('cancelled');
  });

  it("two checks racing, each holding the other's channel, mark the alert fired once both sends are in (#11768)", async () => {
    const gate = () => {
      let open!: () => void;
      let entered!: () => void;
      const opened = new Promise<void>((r) => (open = r));
      const waiting = new Promise<void>((r) => (entered = r));
      return { open, waiting, opened, entered };
    };
    const inappGate = gate();
    const emailGate = gate();
    class GatedInApp extends InAppChannel {
      calls = 0;
      override async deliver(message: OutboundMessage) {
        if (++this.calls === 1) {
          inappGate.entered();
          await inappGate.opened;
        }
        return super.deliver(message);
      }
    }
    class GatedEmail extends SentEmail {
      calls = 0;
      override async deliver(message: OutboundMessage) {
        if (++this.calls === 1) {
          emailGate.entered();
          await emailGate.opened;
        }
        return super.deliver(message);
      }
    }
    const email = new GatedEmail();
    const h = await harness({ email, inapp: new GatedInApp(), confirmedEmail: true });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    const first = h.alerts.evaluateAlert(USER, alert.id);
    await inappGate.waiting;
    const second = h.alerts.evaluateAlert(USER, alert.id);
    await emailGate.waiting;
    inappGate.open();
    const one = await first;
    expect(one.outcome.kind).toBe('fire');
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('active');
    emailGate.open();
    await second;
    expect(email.sent).toHaveLength(1);
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('fired');
    const { triggers } = await h.alerts.triggers(USER, { limit: 10 });
    expect(triggers).toHaveLength(1);
    expect(await h.deliveries.listForNotification(triggers[0]!.notificationId!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: 'inapp', status: 'accepted', attempts: 1 }),
        expect.objectContaining({ channel: 'email', status: 'accepted', attempts: 1 }),
      ]),
    );
  });

  it('a one-shot alert whose email failed permanently is marked fired and never tried again', async () => {
    const { ChannelDeliveryError } = await import('../channels/channel.js');
    class BadAddress extends SentEmail {
      attempts = 0;
      override async deliver(): Promise<{ reference: string }> {
        this.attempts++;
        throw new ChannelDeliveryError('email', 'TEST address rejected', { retryable: false, status: 422 });
      }
    }
    const email = new BadAddress();
    const h = await harness({ email, confirmedEmail: true });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    await h.alerts.evaluateDueAlerts();
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('fired');
    await h.alerts.evaluateDueAlerts();
    expect(email.attempts).toBe(1);
  });

  it('a one-shot alert whose email keeps failing is marked fired once its attempts run out', async () => {
    const { ChannelDeliveryError } = await import('../channels/channel.js');
    class DownEmail extends SentEmail {
      attempts = 0;
      override async deliver(): Promise<{ reference: string }> {
        this.attempts++;
        throw new ChannelDeliveryError('email', 'TEST gateway unavailable', { retryable: true, status: 503 });
      }
    }
    const email = new DownEmail();
    const h = await harness({ email, confirmedEmail: true });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    for (let i = 0; i < 5; i++) await h.alerts.evaluateDueAlerts();
    expect(email.attempts).toBe(3);
    expect((await h.alertStore.get(USER, alert.id))!.status).toBe('fired');
    const { triggers } = await h.alerts.triggers(USER, { limit: 10 });
    expect(triggers).toHaveLength(1);
  });
});

describe('the trigger history after a replayed firing', () => {
  it('a firing replayed after its inbox write still names its notification, so the history shows where it went (J-charts-desk-10 #5)', async () => {
    const log = new (class extends MemoryAlertTriggerLog {
      failed = false;
      override async record(trigger: Parameters<MemoryAlertTriggerLog['record']>[0]) {
        if (!this.failed) {
          this.failed = true;
          throw new Error('crashed before the trigger was logged');
        }
        return super.record(trigger);
      }
    })();
    const email = new SentEmail();
    const h = await harness({ email, confirmedEmail: true, triggerLog: log });
    const alert = await h.alerts.create({ ...rule, channels: ['email'] });
    await expect(h.alerts.evaluateAlert(USER, alert.id)).rejects.toThrow(/crashed/);
    await h.alerts.evaluateAlert(USER, alert.id);
    expect(email.sent).toHaveLength(1);
    const { triggers } = await h.alerts.triggers(USER, { limit: 10 });
    expect(triggers).toHaveLength(1);
    expect(triggers[0]!.notificationId).not.toBeNull();
    const delivered = (await h.alerts.triggerDeliveries(USER, triggers)).get(`${alert.id}:1`);
    expect(delivered?.channels.map((c) => [c.channel, c.status])).toContainEqual(['email', 'accepted']);
  });
});
