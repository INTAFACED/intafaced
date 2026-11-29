import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import type { NotificationChannel, OutOfAppChannel, OutboundMessage } from './channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const USER = '11111111-1111-4111-8111-111111111111';

class RecordingChannel implements NotificationChannel {
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  constructor(readonly channel: OutOfAppChannel) {}
  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    return { reference: `ref-${this.sent.length}` };
  }
}

describe('event handlers honour asked-only out-of-app channels', () => {
  it('sends only to email (not confirmed sms) for agentRunCompleted, quantOrderFilled, and agentUsageAlertCrossed', async () => {
    const email = new RecordingChannel('email');
    const sms = new RecordingChannel('sms');
    const registry = new ChannelRegistry([
      new InAppChannel(),
      email,
      new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
      sms,
    ] as never);
    const targets = new MemoryTargetStore();
    const now = new Date();
    const expires = new Date(now.getTime() + 60_000);
    await targets.upsert({
      userId: USER,
      channel: 'email',
      address: 'ada@example.com',
      locale: 'en',
      verifyTokenHash: 'e',
      verifyExpiresAt: expires,
    } as never);
    await targets.markVerified(USER, 'email', 'e', now);
    await targets.upsert({
      userId: USER,
      channel: 'sms',
      address: '+447700900000',
      locale: 'en',
      verifyTokenHash: 's',
      verifyExpiresAt: expires,
    } as never);
    await targets.markVerified(USER, 'sms', 's', now);

    const deliveries = new MemoryDeliveryStore();
    const dispatcher = new NotificationDispatcher(registry, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true } as never);
    const notify = new NotifyService(
      new MemoryNotifyStore(),
      { fanoutEnabled: true } as never,
      { targets, deliveries, channels: registry, dispatcher } as never,
    );

    const bus = new MemoryEventBus();
    await subscribeNotificationEvents(bus as never, notify);

    await bus.publish('agentRunCompleted', {
      runId: '22222222-2222-4222-8222-222222222222',
      userId: USER,
      sessionId: '33333333-3333-4333-8333-333333333333',
      agentId: 'agent-1',
      notice: 'email',
      finishedAt: '2026-11-23T00:00:00.000Z',
    } as never);
    await bus.publish('quantOrderFilled', {
      eventId: 'quant.fill:a1:r1:1',
      userId: USER,
      strategyId: 'strat-1',
      strategyVersion: 1,
      runId: 'run-1',
      alertId: 'alert-1',
      mode: 'paper',
      symbol: 'BTC/USDT',
      side: 'buy',
      qty: '0.5',
      price: '50000',
      filledAt: '2026-11-23T00:00:00.000Z',
      message: 'Filled 0.5 BTC/USDT at 50000',
      channels: ['email'],
    } as never);
    await bus.publish('agentUsageAlertCrossed', {
      alertKey: 'agents.usage_alert:44444444-4444-4444-8444-444444444444:2026-11',
      userId: USER,
      agentId: '44444444-4444-4444-8444-444444444444',
      month: '2026-11',
      alertAt: '10',
      spent: '12',
      assetId: 'USDC',
      email: true,
    } as never);

    expect(email.sent).toHaveLength(3);
    expect(sms.sent).toEqual([]);
  });
});
