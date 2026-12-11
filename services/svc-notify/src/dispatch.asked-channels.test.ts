import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import type { NotificationChannel } from './channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher, type DispatchOptions } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

/**
 * J-agents-02 #6: the person ticked "Also by email" for an agent's spend alert. The email they asked for gets a delivery
 * row even when it could not go, so Delivery history shows what happened to it: `channel.not_configured` while the
 * platform has no email sender, `channel.no_target` or `channel.target_unverified` when a sender is set but the person
 * has no confirmed address, `channel.disabled` when sending is switched off. A message whose channels nobody asked for
 * keeps the old rule: nothing is written on a channel nobody can use.
 */

const USER = '11111111-1111-4111-8111-1111111111a1';
const AGENT = '33333333-3333-4333-8333-3333333333a3';

const unconfigured = () => new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']);

function registry(email: NotificationChannel = unconfigured()) {
  return new ChannelRegistry([
    new InAppChannel(),
    email,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
}

function dispatcher(
  deliveries: MemoryDeliveryStore,
  options: Partial<DispatchOptions> = {},
  reg = registry(),
  targets = new MemoryTargetStore(),
): NotificationDispatcher {
  return new NotificationDispatcher(reg, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true, ...options });
}

describe('the agent spend alert asks for email only when the person ticked it (J-agents-02 #6)', () => {
  async function wired() {
    const deliveries = new MemoryDeliveryStore();
    const targets = new MemoryTargetStore();
    const channels = registry();
    const notify = new NotifyService(
      new MemoryNotifyStore(),
      { fanoutEnabled: true },
      { targets, deliveries, channels, dispatcher: dispatcher(deliveries, {}, channels, targets) },
    );
    const bus = new MemoryEventBus('svc-agents');
    await subscribeNotificationEvents(bus, notify);
    return { bus, notify, deliveries };
  }
  const crossed = (email: boolean) => ({
    alertKey: `agents.usage_alert:${AGENT}:2026-11`,
    userId: USER,
    agentId: AGENT,
    month: '2026-11',
    alertAt: '0.01',
    spent: '0.0102',
    assetId: 'USDT',
    email,
  });
  const channelsOf = async (notify: NotifyService, deliveries: MemoryDeliveryStore) => {
    const [row] = (await notify.list({ userId: USER, limit: 5, unreadOnly: false })).items;
    return (await deliveries.listForNotification(row!.id))
      .map((d) => [d.channel, d.status, d.refusalCode])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  };

  it('email ticked: the inbox row and a refused email row, channel.not_configured', async () => {
    const { bus, notify, deliveries } = await wired();
    await bus.publish('agentUsageAlertCrossed', crossed(true));
    expect(await channelsOf(notify, deliveries)).toEqual([
      ['email', 'refused', 'channel.not_configured'],
      ['inapp', 'accepted', null],
    ]);
  });

  it('email not ticked: the inbox row alone', async () => {
    const { bus, notify, deliveries } = await wired();
    await bus.publish('agentUsageAlertCrossed', crossed(false));
    expect(await channelsOf(notify, deliveries)).toEqual([['inapp', 'accepted', null]]);
  });
});
