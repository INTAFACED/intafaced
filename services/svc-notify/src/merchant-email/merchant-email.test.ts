import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { InAppChannel, UnconfiguredChannel } from '../channels/gateway.js';
import { ChannelDeliveryError, type NotificationChannel, type OutboundMessage } from '../channels/channel.js';
import { ChannelRegistry } from '../channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from '../channel-store.js';
import { NotificationDispatcher } from '../dispatch.js';
import { NotifyService } from '../notify-service.js';
import { MemoryMuteStore } from '../preferences/mute.js';
import { MemoryNotifyStore } from '../store.js';
import { deliverMerchantEmail, type MerchantPayEvent } from './merchant-email.js';

const USER = 'merchant-user-1';
const CONFIRMED = 'confirmed@example.test';

const refund = (over: Partial<Extract<MerchantPayEvent, { name: 'payment.refunded' }>> = {}): MerchantPayEvent => ({
  name: 'payment.refunded',
  eventId: 'evt-refund-1',
  recipientUserId: USER,
  paymentId: 'pay-1',
  amount: '10.500',
  assetId: 'USDT',
  outcome: 'refunded',
  ...over,
});

const invite = (over: Partial<Extract<MerchantPayEvent, { name: 'invited' }>> = {}): MerchantPayEvent => ({
  name: 'invited',
  eventId: 'evt-invite-1',
  recipientUserId: USER,
  role: 'finance',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  inviteOpen: true,
  ...over,
});

/** Records deliver() calls. A retryable failure is thrown before the call is counted as a send. */
class SpyEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  failuresLeft: number;

  constructor(failures = 0) {
    this.failuresLeft = failures;
  }

  async deliver(message: OutboundMessage) {
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      throw new ChannelDeliveryError(this.channel, 'gateway responded 503', { retryable: true, status: 503 });
    }
    this.sent.push(message);
    return { reference: `spy-${this.sent.length}` };
  }
}

function harness(email: NotificationChannel, options: { outOfAppEnabled?: boolean; maxAttempts?: number } = {}) {
  const channels = new ChannelRegistry([
    new InAppChannel(),
    email,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const muteStore = new MemoryMuteStore();
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: options.maxAttempts ?? 3,
    outOfAppEnabled: options.outOfAppEnabled ?? true,
    mutePrefsOf: (userId) => muteStore.get(userId),
  });
  const notify = new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher, muteStore });
  return { notify, store, targets, deliveries, muteStore, channels };
}

async function confirm(targets: MemoryTargetStore, userId: string, address = CONFIRMED): Promise<void> {
  await targets.upsert({
    userId,
    channel: 'email',
    address,
    locale: 'en',
    verifyTokenHash: 'x'.repeat(64),
    verifyExpiresAt: new Date(Date.now() + 60_000),
  });
  await targets.markVerified(userId, 'email', 'x'.repeat(64), new Date());
}

describe('merchant email through the notify pipeline', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('sends nothing when out-of-app delivery is off, for a critical event and an action event', async () => {
    const spy = new SpyEmail();
    const h = harness(spy, { outOfAppEnabled: false });
    await confirm(h.targets, USER);
    const money = await deliverMerchantEmail({ notify: h.notify }, refund());
    const team = await deliverMerchantEmail({ notify: h.notify }, invite());
    expect(money).toMatchObject({ status: 'refused', code: 'channel.disabled' });
    expect(team).toMatchObject({ status: 'refused', code: 'channel.disabled' });
    expect(spy.sent).toEqual([]);
  });

  it('does not send a muted invite, and still sends a muted refund to the confirmed target', async () => {
    const spy = new SpyEmail();
    const h = harness(spy);
    await confirm(h.targets, USER);
    await h.muteStore.setMuted(USER, 'email', true);
    const skipped = await deliverMerchantEmail({ notify: h.notify }, invite());
    expect(skipped).toMatchObject({ status: 'preference_off' });
    expect(spy.sent).toEqual([]);
    const money = await deliverMerchantEmail({ notify: h.notify }, refund({ eventId: 'evt-refund-muted' }));
    expect(money).toMatchObject({ status: 'sent' });
    expect(spy.sent).toHaveLength(1);
    expect(spy.sent[0]?.address).toBe(CONFIRMED);
    expect(spy.sent[0]?.href).toBe('/pay/payments/pay-1');
  });
});
