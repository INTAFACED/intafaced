import { describe, expect, it } from 'vitest';
import { MemoryNotifyStore } from './store.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotifyService } from './notify-service.js';
import { NotificationDispatcher } from './dispatch.js';
import { ChannelRegistry } from './channels/registry.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';

function deps() {
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const channels = new ChannelRegistry([
    new InAppChannel(),
    new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']),
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true });
  return { store, targets, deliveries, channels, dispatcher };
}

describe('registerTarget verify TTL refuse', () => {
  it('owner-explicit 15 still registers (channel may refuse not_configured)', async () => {
    const { store, ...channelDeps } = deps();
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper' },
      channelDeps,
    );
    const outcome = await notify.registerTarget({
      userId: 'u1',
      channel: 'email',
      address: 'a@b.c',
      locale: 'en',
    });
    expect(outcome.status).toBe('refused');
    if (outcome.status === 'refused') expect(outcome.code).toBe('channel.not_configured');
    const [row] = await channelDeps.targets.list('u1');
    expect(row?.address).toBe('a@b.c');
    expect(row?.verifiedAt).toBeNull();
  });
});
