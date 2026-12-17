import { describe, expect, it } from 'vitest';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { ChannelDeliveryError, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher } from './dispatch.js';
import { MemoryNotifyStore, type Notification } from './store.js';
import { NotifyService } from './notify-service.js';
import { MemoryRecipientHealthStore } from './recipient-health.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const USER = 'user-1';
const ADDRESS = 'ada@example.com';

class ScriptedEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  mode: 'ok' | 'reject' | 'transient' = 'reject';
  sent: OutboundMessage[] = [];
  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    if (this.mode === 'ok') return { reference: `ref-${this.sent.length}` };
    throw new ChannelDeliveryError('email', 'mailbox does not exist', {
      retryable: this.mode === 'transient',
      status: this.mode === 'reject' ? 422 : 503,
    });
  }
}

let counter = 0;
function note(overrides: Partial<Notification> = {}): Notification {
  counter += 1;
  const id = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
  return {
    id,
    userId: USER,
    kind: 'trade.fill',
    severity: 'info',
    titleKey: 'notify.trade.fill.title',
    bodyKey: 'notify.trade.fill.body',
    params: { side: 'buy', qty: '1', marketId: 'BTC-USDT', price: '1' },
    href: null,
    readAt: null,
    sourceSubject: 'intafaced.trade.fill.settled',
    sourceIdempotencyKey: `k-${counter}`,
    createdAt: new Date(TEST_NOW_MS),
    ...overrides,
  } as Notification;
}

async function harness(threshold: number | null) {
  const email = new ScriptedEmail();
  const registry = new ChannelRegistry([
    new InAppChannel(),
    email,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  await targets.upsert({
    userId: USER,
    channel: 'email',
    address: ADDRESS,
    locale: 'en',
    verifyTokenHash: 'h',
    verifyExpiresAt: new Date(TEST_NOW_MS + 60_000),
  });
  await targets.markVerified(USER, 'email', 'h', new Date(TEST_NOW_MS));
  const health = new MemoryRecipientHealthStore(() => targets.all());
  const dispatcher = new NotificationDispatcher(registry, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    recipientHealth: {
      quarantineOf: async (userId, channel, address) => (threshold === null ? null : health.quarantineOf(userId, channel, address)),
      record: async (input) => {
        await health.record({ ...input, code: input.code ?? undefined, threshold, now: new Date(TEST_NOW_MS) });
      },
    },
  });
  const service = new NotifyService(
    new MemoryNotifyStore(),
    { fanoutEnabled: true },
    {
      targets,
      deliveries,
      channels: registry,
      dispatcher,
      recipientHealth: health,
      quarantineThreshold: threshold,
    },
  );
  return { email, targets, health, dispatcher, service };
}

describe('recipient quarantine', () => {
  it('refuses a held email when the address was quarantined before the hold is released', async () => {
    const { MemoryHoldStore } = await import('./preferences/account.js');
    const { releaseDueHolds } = await import('./preferences/release.js');
    const h = await harness(1);
    const held = note();
    const now = new Date(TEST_NOW_MS);
    const holds = new MemoryHoldStore();
    await holds.hold({ userId: USER, notificationId: held.id, channel: 'email', holdUntil: now });
    await h.dispatcher.dispatch(note());
    expect(await h.health.quarantineOf(USER, 'email', ADDRESS)).toMatchObject({
      reason: 'consecutive_failures:1:channel.transport_rejected',
    });
    h.email.mode = 'ok';
    const deliveries = new MemoryDeliveryStore();
    const dispatcher = new NotificationDispatcher(
      new ChannelRegistry([new InAppChannel(), h.email, new UnconfiguredChannel('push', []), new UnconfiguredChannel('sms', [])]),
      h.targets,
      deliveries,
      {
        maxAttempts: 3,
        outOfAppEnabled: true,
        loadNotification: async () => held,
        recipientHealth: {
          quarantineOf: (userId, channel, address) => h.health.quarantineOf(userId, channel, address),
          record: async () => {},
        },
      },
    );
    await releaseDueHolds(holds, dispatcher, now);
    const rows = await deliveries.listForNotification(held.id);
    expect(rows).toContainEqual(
      expect.objectContaining({
        channel: 'email',
        status: 'refused',
        refusalCode: 'channel.recipient_quarantined',
        detail: 'consecutive_failures:1:channel.transport_rejected',
      }),
    );
    expect(h.email.sent).toHaveLength(1);
  });
});
