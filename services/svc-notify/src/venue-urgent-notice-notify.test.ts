import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { ChannelDeliveryError, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { InAppChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { EMPTY_MUTE_PREFS, type ChannelMutePrefs } from './preferences/mute.js';
import { MemoryNotifyStore } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const WALLET_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

class SpyChannel implements NotificationChannel {
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  nextStatus: number | null = null;

  constructor(readonly channel: 'email' | 'push' | 'sms') {}

  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    if (this.nextStatus !== null) {
      const status = this.nextStatus;
      this.nextStatus = null;
      throw new ChannelDeliveryError(this.channel, `gateway responded ${status}`, {
        retryable: status === 429 || status >= 500,
        status,
      });
    }
    return { reference: `${this.channel}-${this.sent.length}` };
  }
}

async function setup(muteByUser: Record<string, ChannelMutePrefs> = {}) {
  const push = new SpyChannel('push');
  const email = new SpyChannel('email');
  const sms = new SpyChannel('sms');
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const channels = new ChannelRegistry([new InAppChannel(), email, push, sms]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    mutePrefsOf: (userId) => muteByUser[userId] ?? EMPTY_MUTE_PREFS,
  });
  const notify = new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  return { push, email, sms, store, targets, deliveries, notify, bus };
}

async function verifyTarget(targets: MemoryTargetStore, input: { userId: string; channel: 'push' | 'email' | 'sms'; address: string }) {
  const now = new Date();
  await targets.upsert({
    ...input,
    locale: 'en',
    verifyTokenHash: 'hash',
    verifyExpiresAt: new Date(now.getTime() + 60_000),
  });
  await targets.markVerified(input.userId, input.channel, 'hash', now);
}

function makeUrgent(over: Partial<PayloadOf<'venueUrgentNotice'>> = {}): PayloadOf<'venueUrgentNotice'> {
  return {
    alertKey: `urgent:${ALICE}:hyperliquid:${WALLET_A}:-:BTC-PERP:unprotected:0`,
    userId: ALICE,
    owner: WALLET_A,
    subAccount: null,
    symbol: 'BTC-PERP',
    coin: 'BTC',
    danger: 'no_stop',
    side: 'long',
    cost: '687',
    basis: 'worst_day',
    distancePct: null,
    coveredShare: null,
    test: true,
    raisedAt: '2026-12-26T02:00:00.000Z',
    ...over,
  };
}

describe('closed-app urgent notices (venueUrgentNotice)', () => {
  it('delivers the exact screen sentence via push only, dedupes on alertKey, and never leaks across users', async () => {
    const { push, email, sms, targets, notify, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice-device-token' });
    await verifyTarget(targets, { userId: ALICE, channel: 'email', address: 'alice@example.com' });
    await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob-device-token' });

    const payload = makeUrgent();
    await bus.publish('venueUrgentNotice', payload);
    // Duplicate publish with the same alertKey must NOT send a second push or create a second row.
    await bus.publish('venueUrgentNotice', payload);

    expect(push.sent).toHaveLength(1);
    expect(email.sent).toHaveLength(0);
    expect(sms.sent).toHaveLength(0);
    expect(push.sent[0]?.address).toBe('https://push.example.invalid/alice-device-token');
    expect(push.sent[0]?.title).toBe('BTC has no stop');
    expect(push.sent[0]?.body).toContain('BTC’s worst day this year would close your trade, costing $687.');
    expect(push.sent[0]?.href).toBe('/trade/futures?symbol=BTC-PERP&stop=1');

    const aliceInbox = await notify.list({ userId: ALICE, limit: 20, unreadOnly: false });
    const bobInbox = await notify.list({ userId: BOB, limit: 20, unreadOnly: false });
    expect(aliceInbox.items).toHaveLength(1);
    expect(bobInbox.items).toHaveLength(0);
  });

  it('sends no push when the person has not allowed pushes (no verified push target or push muted)', async () => {
    const { push, targets, deliveries, notify, bus } = await setup({
      [BOB]: { muted: new Set(['push']) },
    });
    // Alice has only email verified, never allowed push; Bob verified push then muted push.
    await verifyTarget(targets, { userId: ALICE, channel: 'email', address: 'alice@example.com' });
    await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob-device-token' });

    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:alice:no-push:0' }));
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: BOB, alertKey: 'urgent:bob:muted:0' }));

    expect(push.sent).toHaveLength(0);
    const aliceRow = (await notify.list({ userId: ALICE, limit: 5, unreadOnly: false })).items[0];
    const bobRow = (await notify.list({ userId: BOB, limit: 5, unreadOnly: false })).items[0];
    expect(aliceRow).toBeDefined();
    expect(bobRow).toBeDefined();
    if (!aliceRow || !bobRow) throw new Error('expected inbox rows');
    expect((await deliveries.listForNotification(aliceRow.id)).find((d) => d.channel === 'push')?.refusalCode).toBe('channel.no_target');
    expect((await deliveries.listForNotification(bobRow.id)).find((d) => d.channel === 'push')?.refusalCode).toBe('channel.muted');
  });

  it('renders exact screen copy for near-liquidation, 10% fallback, partial stop, and late stop', async () => {
    const { push, targets, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice-device-token' });

    await bus.publish(
      'venueUrgentNotice',
      makeUrgent({
        alertKey: 'urgent:forced:0',
        danger: 'forced_close',
        cost: '4,189.41',
        basis: 'liquidation',
        distancePct: '4.2',
      }),
    );
    await bus.publish(
      'venueUrgentNotice',
      makeUrgent({
        alertKey: 'urgent:short-10pct:0',
        danger: 'no_stop',
        side: 'short',
        cost: '500',
        basis: 'ten_pct',
      }),
    );
    await bus.publish(
      'venueUrgentNotice',
      makeUrgent({
        alertKey: 'urgent:part:0',
        danger: 'part_stop',
        cost: '320',
        basis: 'worst_day',
        coveredShare: '40%',
      }),
    );
    await bus.publish(
      'venueUrgentNotice',
      makeUrgent({
        alertKey: 'urgent:late:0',
        danger: 'late_stop',
        cost: '687',
        basis: 'worst_day',
      }),
    );

    expect(push.sent).toHaveLength(4);
    expect(push.sent[0]?.body).toContain('BTC is 4.2% from liquidation. That would cost you $4,189.41.');
    expect(push.sent[1]?.body).toContain('A 10% rise would close your BTC trade, costing $500.');
    expect(push.sent[2]?.body).toContain('BTC stop only covers 40%. Its worst day this year would cost you $320 on the rest.');
    expect(push.sent[3]?.body).toContain('BTC stop comes after liquidation. Its worst day this year would cost you $687.');
  });

  it('removes dead push subscriptions on upstream 404 or 410 so future notices do not retry them', async () => {
    const { push, targets, bus } = await setup();
    const deadSub410 = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/dead-410',
      keys: { p256dh: 'A'.repeat(24), auth: 'B'.repeat(16) },
    });
    const deadSub404 = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/dead-404',
      keys: { p256dh: 'C'.repeat(24), auth: 'D'.repeat(16) },
    });

    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: deadSub410 });
    push.nextStatus = 410;
    await bus.publish('venueUrgentNotice', makeUrgent({ alertKey: 'urgent:dead-410:0' }));
    expect(await targets.list(ALICE)).toHaveLength(0);

    await verifyTarget(targets, { userId: BOB, channel: 'push', address: deadSub404 });
    push.nextStatus = 404;
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: BOB, alertKey: 'urgent:dead-404:0' }));
    expect(await targets.list(BOB)).toHaveLength(0);
  });

  it('strips a shared device push subscription from the first user once another user verifies it', async () => {
    const { push, targets, bus } = await setup();
    const sharedEndpoint = 'https://fcm.googleapis.com/fcm/send/shared-laptop-device';
    const subAsAlice = JSON.stringify({ endpoint: sharedEndpoint, keys: { p256dh: 'A'.repeat(24), auth: 'B'.repeat(16) } });
    const subAsBob = JSON.stringify({ keys: { auth: 'C'.repeat(16), p256dh: 'D'.repeat(24) }, endpoint: sharedEndpoint });

    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: subAsAlice });
    await verifyTarget(targets, { userId: BOB, channel: 'push', address: subAsBob });

    // Alice's device target was removed when Bob verified the same endpoint, so Alice's urgent notice never reaches Bob's device.
    expect(await targets.verified(ALICE)).toHaveLength(0);
    expect(await targets.verified(BOB)).toHaveLength(1);

    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:alice-after-handover:0' }));
    expect(push.sent).toHaveLength(0);
  });
});
