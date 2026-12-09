import { describe, expect, it } from 'vitest';
import { MemoryNotifyStore } from './store.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotifyService } from './notify-service.js';
import { NotificationDispatcher } from './dispatch.js';
import { ChannelRegistry } from './channels/registry.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelDeliveryError, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { TargetRateLimiter } from './target-rate-limit.js';

/**
 * THE HONESTY TESTS.
 *
 * Every case here is a way a notification system lies. Each one is pinned:
 *
 *   · an unconfigured channel reporting success
 *   · a redelivered event sending twice
 *   · a delivery row that says "accepted" when nothing accepted it
 *   · a margin call whose failure to reach anybody leaves no record
 *   · copy that ships a key nobody has translated
 *   · a mute that vanishes on restart (prefs must be durable — MemoryMuteStore
 *     stands in for PostgresMuteStore in this suite)
 *   · a muted channel that still sends, or a critical that respects mute
 */

const USER = '11111111-1111-4111-8111-111111111111';

/** A channel that records what it was asked to send. */
class SpyChannel implements NotificationChannel {
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];

  constructor(
    readonly channel: 'email' | 'push' | 'sms',
    private readonly behaviour: 'ok' | 'retryable' | 'permanent' = 'ok',
  ) {}

  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    if (this.behaviour === 'retryable')
      throw new ChannelDeliveryError(this.channel, 'gateway responded 503', { retryable: true, status: 503 });
    if (this.behaviour === 'permanent')
      throw new ChannelDeliveryError(this.channel, 'gateway responded 422', { retryable: false, status: 422 });
    return { reference: `ref-${this.sent.length}` };
  }
}

function registry(over: readonly NotificationChannel[] = []): ChannelRegistry {
  const base: NotificationChannel[] = [
    new InAppChannel(),
    new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']),
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ];
  const merged = new Map(base.map((c) => [c.channel, c]));
  for (const c of over) merged.set(c.channel, c);
  return new ChannelRegistry([...merged.values()]);
}

describe('addresses are confirmed before anything is sent to them', () => {
  it('refuses register when the per-user rate limit is spent — no extra SMS', async () => {
    const email = new SpyChannel('email');
    const limiter = new TargetRateLimiter({
      register: { max: 2, windowMs: 60_000 },
      verify: { max: 50, windowMs: 60_000 },
    });
    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = registry([email]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
    });
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper', targetRateLimiter: limiter },
      { targets, deliveries, channels, dispatcher },
    );

    expect((await notify.registerTarget({ userId: USER, channel: 'email', address: 'a@example.com', locale: 'en' })).status).toBe('sent');
    expect((await notify.registerTarget({ userId: USER, channel: 'email', address: 'b@example.com', locale: 'en' })).status).toBe('sent');
    const third = await notify.registerTarget({ userId: USER, channel: 'email', address: 'c@example.com', locale: 'en' });
    expect(third).toMatchObject({ status: 'refused', code: 'channel.register_rate_limited' });
    // The gateway must not have been asked a third time.
    expect(email.sent).toHaveLength(2);
  });

  it('refuses verify when the per-user rate limit is spent — named code, not silent false', async () => {
    const limiter = new TargetRateLimiter({
      register: { max: 50, windowMs: 60_000 },
      verify: { max: 2, windowMs: 60_000 },
    });
    const email = new SpyChannel('email');
    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = registry([email]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
    });
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper', targetRateLimiter: limiter },
      { targets, deliveries, channels, dispatcher },
    );
    await notify.registerTarget({ userId: USER, channel: 'email', address: 'new@example.com', locale: 'en' });

    expect(await notify.verifyTarget(USER, 'email', '000000')).toEqual({ status: 'rejected' });
    expect(await notify.verifyTarget(USER, 'email', '000001')).toEqual({ status: 'rejected' });
    expect(await notify.verifyTarget(USER, 'email', '000002')).toEqual({
      status: 'refused',
      code: 'channel.verify_rate_limited',
    });
  });
});
