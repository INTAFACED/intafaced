import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { ChannelDeliveryError, ChannelRefusal, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { InAppChannel } from './channels/gateway.js';
import { ChannelRegistry, channelsFromEnv } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { EMPTY_MUTE_PREFS, type ChannelMutePrefs } from './preferences/mute.js';
import { pushKeyPolicy } from './push-key.js';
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
    expect(push.sent[0]?.title).toBe('BTC has no auto-sell');
    expect(push.sent[0]?.body).toBe('BTC’s worst day this year would close your trade, costing $687.');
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
        side: 'short',
        cost: '687',
        basis: 'worst_day',
      }),
    );

    expect(push.sent).toHaveLength(4);
    expect(push.sent[0]?.title).toBe('BTC is near liquidation');
    expect(push.sent[0]?.body).toBe('BTC is 4.2% from liquidation. That would cost you $4,189.41.');
    expect(push.sent[1]?.title).toBe('BTC has no auto-close');
    expect(push.sent[1]?.body).toBe('A 10% rise would close your BTC trade, costing $500.');
    expect(push.sent[2]?.title).toBe('BTC auto-sell is partial');
    expect(push.sent[2]?.body).toBe('BTC auto-sell only covers 40%. Its worst day this year would cost you $320 on the rest.');
    expect(push.sent[3]?.title).toBe('BTC auto-close comes after liquidation');
    expect(push.sent[3]?.body).toBe('BTC auto-close comes after liquidation. Its worst day this year would cost you $687.');
    // Never say "auto-sell" on a short trade.
    expect(push.sent[1]?.title.toLowerCase()).not.toContain('auto-sell');
    expect(push.sent[3]?.title.toLowerCase()).not.toContain('auto-sell');
    expect(push.sent[3]?.body.toLowerCase()).not.toContain('auto-sell');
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

  it('never sends non-urgent notices (trade.fill, wallet.received, critical liquidation, price alerts) over push even when verified', async () => {
    const { push, email, targets, deliveries, notify, bus } = await setup();
    const notifyWithVerify = new NotifyService(
      new MemoryNotifyStore(),
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-pepper-for-verify-only' },
      {
        targets,
        deliveries,
        channels: new ChannelRegistry([new InAppChannel(), email, push, new SpyChannel('sms')]),
        dispatcher: new NotificationDispatcher(
          new ChannelRegistry([new InAppChannel(), email, push, new SpyChannel('sms')]),
          targets,
          deliveries,
          { maxAttempts: 3, outOfAppEnabled: true },
        ),
      },
    );

    const sub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/alice-verified-device',
      keys: { p256dh: 'A'.repeat(24), auth: 'B'.repeat(16) },
    });
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: sub });
    await verifyTarget(targets, { userId: ALICE, channel: 'email', address: 'alice@example.com' });

    const fill = await notify.create({
      userId: ALICE,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'fill-must-not-push',
    });
    const deposit = await notify.create({
      userId: ALICE,
      kind: 'wallet.received',
      titleKey: 'notify.wallet.received.title',
      bodyKey: 'notify.wallet.received.body',
      severity: 'info',
      sourceSubject: 'intafaced.wallet.received',
      sourceIdempotencyKey: 'deposit-must-not-push',
    });
    const liq = await notify.create({
      userId: ALICE,
      kind: 'trade.position.liquidated',
      titleKey: 'notify.trade.position.liquidated.title',
      bodyKey: 'notify.trade.position.liquidated.body',
      severity: 'critical',
      sourceSubject: 'intafaced.trade.position.liquidated',
      sourceIdempotencyKey: 'liq-must-not-push',
    });
    const priceAlert = await notify.create({
      userId: ALICE,
      kind: 'alert.price.crossed',
      titleKey: 'notify.alert.price.crossed.title',
      bodyKey: 'notify.alert.price.crossed.body',
      severity: 'action',
      sourceSubject: 'intafaced.notify.alert.price.crossed',
      sourceIdempotencyKey: 'price-alert-must-not-push',
      askedChannels: ['push'],
      onlyAsked: true,
    });

    expect(push.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(3);
    for (const res of [fill, deposit, liq, priceAlert]) {
      const id = res.notification?.id;
      expect(id).toBeDefined();
      const row = (await deliveries.listForNotification(id!)).find((d) => d.channel === 'push');
      expect(row).toMatchObject({ status: 'refused', refusalCode: 'channel.disabled' });
    }

    // Verification code (`notify.channel.verify`) and urgent trade warnings (`trade.urgent.*`) still send over push.
    const reg = await notifyWithVerify.registerTarget({ userId: ALICE, channel: 'push', address: sub, locale: 'en' });
    expect(reg.status).toBe('sent');
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]?.kind).toBe('notify.channel.verify');

    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: sub });
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:alice-allowed:0' }));
    expect(push.sent).toHaveLength(2);
    expect(push.sent[1]?.kind).toBe('trade.urgent.no_stop');
  });

  it('marks a configured push gateway available after /health probe, stays unprobed when unhealthy, and refuses non-urgent kinds in PushChannel', async () => {
    let healthStatus = 200;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, method, body });
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: healthStatus === 200 }), { status: healthStatus });
      }
      return new Response(JSON.stringify({ id: 'gw-msg-1' }), { status: 201 });
    };

    const channels = channelsFromEnv(
      {
        NOTIFY_PUSH_GATEWAY_URL: 'http://127.0.0.1:6295/push',
        NOTIFY_PUSH_GATEWAY_TOKEN: 'beta-push-token-0123456789',
        NOTIFY_GATEWAY_TIMEOUT_MS: 2_000,
      },
      fakeFetch,
    );

    // Before probing, push is honestly reported as configured but unprobed (unavailable).
    expect(channels.status().find((s) => s.channel === 'push')).toMatchObject({
      configured: true,
      available: false,
      reason: 'channel.unprobed',
    });

    // After /health returns 200, push becomes available so customer channelState unlocks the device switch.
    await channels.probeAll();
    expect(calls[0]).toEqual({ url: 'http://127.0.0.1:6295/health', method: 'GET', body: null });
    expect(channels.status().find((s) => s.channel === 'push')).toMatchObject({
      configured: true,
      available: true,
      reason: null,
    });
    expect(channels.availableChannels()).toContain('push');

    // PushChannel itself refuses non-urgent kinds before ever hitting the gateway.
    const pushAdapter = channels.get('push');
    const sub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/probe-test',
      keys: { p256dh: 'A'.repeat(24), auth: 'B'.repeat(16) },
    });
    await expect(
      pushAdapter.deliver({
        notificationId: 'n-fill',
        userId: ALICE,
        channel: 'push',
        kind: 'trade.fill',
        severity: 'info',
        titleKey: 'notify.trade.fill.title',
        bodyKey: 'notify.trade.fill.body',
        title: 'Order filled',
        body: 'Filled 0.1 BTC',
        href: '/trade/futures',
        locale: 'en',
        address: sub,
        idempotencyKey: 'n-fill:push',
      }),
    ).rejects.toThrow(ChannelRefusal);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);

    // Urgent notice passes through with kind included in the POST JSON.
    const receipt = await pushAdapter.deliver({
      notificationId: 'n-urgent',
      userId: ALICE,
      channel: 'push',
      kind: 'trade.urgent.no_stop',
      severity: 'action',
      titleKey: 'notify.trade.urgent.no_stop.title_long',
      bodyKey: 'notify.trade.urgent.no_stop.body_worst_day',
      title: 'BTC has no auto-sell',
      body: 'BTC’s worst day this year would close your trade, costing $687.',
      href: '/trade/futures?symbol=BTC-PERP&stop=1',
      locale: 'en',
      address: sub,
      idempotencyKey: 'n-urgent:push',
    });
    expect(receipt.reference).toBe('gw-msg-1');
    expect(calls.find((c) => c.method === 'POST')?.body?.['kind']).toBe('trade.urgent.no_stop');

    // If /health later fails, re-probing honestly marks push unavailable again.
    healthStatus = 503;
    await channels.probeAll();
    expect(channels.status().find((s) => s.channel === 'push')).toMatchObject({
      configured: true,
      available: false,
      reason: 'channel.unprobed',
    });

    // When out-of-app is disabled globally, probeAll never probes and push reports channel.disabled.
    const disabledCalls = calls.length;
    const disabled = channelsFromEnv(
      {
        NOTIFY_PUSH_GATEWAY_URL: 'http://127.0.0.1:6295/push',
        NOTIFY_PUSH_GATEWAY_TOKEN: 'beta-push-token-0123456789',
        NOTIFY_GATEWAY_TIMEOUT_MS: 2_000,
        NOTIFY_OUT_OF_APP_ENABLED: false,
      },
      fakeFetch,
    );
    await disabled.probeAll();
    expect(calls.length).toBe(disabledCalls);
    expect(disabled.status().find((s) => s.channel === 'push')).toMatchObject({
      configured: true,
      available: false,
      reason: 'channel.disabled',
    });
  });

  it('walks the whole closed-app push lifecycle on beta-shaped env: probe, key, register, verify code, urgent push, fill blocked, sign-out ends it', async () => {
    const token = 'beta-push-token-0123456789abcdef';
    const publicKey = 'B'.repeat(87);
    const pepper = 'a'.repeat(64);
    const betaRawEnv: Record<string, string> = {
      APP_ENV: 'dev',
      NOTIFY_PUSH_GATEWAY_URL: 'http://127.0.0.1:6295/push',
      NOTIFY_PUSH_GATEWAY_TOKEN: token,
      NOTIFY_PUSH_PUBLIC_KEY: publicKey,
      NOTIFY_VERIFY_TTL_MINUTES: '15',
      NOTIFY_VERIFY_CODE_PEPPER: pepper,
      NOTIFY_GATEWAY_TIMEOUT_MS: '2000',
    };

    const delivered: Array<{ idempotencyKey: string | null; body: Record<string, unknown> }> = [];
    const gatewayFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'http://127.0.0.1:6295/health') return new Response(JSON.stringify({ ok: true }), { status: 200 });
      const headers = new Headers(init?.headers);
      if (headers.get('authorization') !== `Bearer ${token}`)
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      delivered.push({ idempotencyKey: headers.get('idempotency-key'), body });
      return new Response(JSON.stringify({ id: `gw-${delivered.length}` }), { status: 201 });
    };

    // 1. Key policy + /health probe unlock the device push switch.
    expect(pushKeyPolicy(betaRawEnv)).toEqual({ publicKey, unsetCode: null });
    const channels = channelsFromEnv(
      {
        ...betaRawEnv,
        NOTIFY_GATEWAY_TIMEOUT_MS: Number(betaRawEnv['NOTIFY_GATEWAY_TIMEOUT_MS']),
      },
      gatewayFetch,
    );
    await channels.probeAll();
    expect(channels.status().find((s) => s.channel === 'push')).toMatchObject({ configured: true, available: true, reason: null });

    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true });
    const notify = new NotifyService(
      store,
      {
        fanoutEnabled: true,
        verifyTtlMinutes: Number(betaRawEnv['NOTIFY_VERIFY_TTL_MINUTES']),
        verifyCodePepper: betaRawEnv['NOTIFY_VERIFY_CODE_PEPPER'],
      },
      { targets, deliveries, channels, dispatcher },
    );
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);

    // 2. Register device -> gateway receives verification push containing a 6-digit code.
    const sub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/beta-walk-device-1',
      keys: { p256dh: 'P'.repeat(40), auth: 'A'.repeat(22) },
    });
    const reg = await notify.registerTarget({ userId: ALICE, channel: 'push', address: sub, locale: 'en' });
    expect(reg.status).toBe('sent');
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.body['kind']).toBe('notify.channel.verify');
    const codeMatch = String(delivered[0]?.body['body'] ?? '').match(/\b(\d{6})\b/);
    expect(codeMatch?.[1]).toBeTruthy();

    // 3. Confirm device with the exact 6-digit code from the push payload.
    const ver = await notify.verifyTarget(ALICE, 'push', codeMatch![1]!);
    expect(ver).toEqual({ status: 'verified' });

    // 4. Urgent bare-trade warning reaches the gateway with the screen sentence and stop link.
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:beta-walk:1' }));
    expect(delivered).toHaveLength(2);
    expect(delivered[1]?.body['kind']).toBe('trade.urgent.no_stop');
    expect(String(delivered[1]?.body['body'] ?? '')).toContain('BTC’s worst day this year would close your trade, costing $687.');

    // 5. Non-urgent fill never reaches the gateway.
    await notify.create({
      userId: ALICE,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'beta-walk-fill',
    });
    expect(delivered).toHaveLength(2);

    // 6. Sign-out removes the push target so subsequent urgent warnings send nothing.
    expect(await notify.removeTarget(ALICE, 'push')).toBe(true);
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:beta-walk:2' }));
    expect(delivered).toHaveLength(2);
  });
});
