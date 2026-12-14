import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryNotifyStore } from './store.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotifyService } from './notify-service.js';
import { NotificationDispatcher } from './dispatch.js';
import { ChannelRegistry } from './channels/registry.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { MemoryMuteStore } from './preferences/mute.js';
import { createNotifyRouter } from './router.js';
import { providerHealth } from './provider-health.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-notify-operator-deliveries-test-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

function principal(scopes: string[]): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
}

function signed(scopes: string[]) {
  const raw = encodePrincipal(principal(scopes));
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-op',
  });
}

function productHarness() {
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const muteStore = new MemoryMuteStore();
  const channels = new ChannelRegistry([
    new InAppChannel(),
    new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']),
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    mutePrefsOf: (userId) => muteStore.get(userId),
  });
  const notify = new NotifyService(
    store,
    { fanoutEnabled: true, verifyTtlMinutes: 15 },
    { targets, deliveries, channels, dispatcher, muteStore },
  );
  return { notify, targets, deliveries };
}

describe('operator delivery outcomes (ops.notifications residual)', () => {
  it('filters by status and aggregates every row, and refuses a session without admin:read', async () => {
    const { notify, deliveries } = productHarness();
    const email = await deliveries.claim('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'email', 3);
    if (!email.claimed) throw new Error('expected claim');
    await deliveries.settle({ id: email.id, attempt: 1, status: 'refused', refusalCode: 'channel.not_configured', attempted: false });
    const inbox = await deliveries.claim('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'inapp', 3);
    if (!inbox.claimed) throw new Error('expected claim');
    await deliveries.settle({ id: inbox.id, attempt: 1, status: 'accepted', attempted: true });

    const caller = createNotifyRouter(notify).createCaller(signed(['admin:read']));
    const refused = await caller.notify.operatorDeliveries({ limit: 20, status: 'refused' });
    expect(refused).toHaveLength(1);
    expect(refused[0]!.status).toBe('refused');

    const totals = await caller.notify.operatorDeliveryAggregates();
    expect(totals.total).toBe(2);
    expect(totals.byStatus).toMatchObject({ accepted: 1, refused: 1, pending: 0 });
    expect(totals.byChannel).toMatchObject({ email: 1, inapp: 1 });

    await expect(
      createNotifyRouter(notify)
        .createCaller(signed(['notify:read']))
        .notify.operatorDeliveryAggregates(),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const health = await caller.notify.operatorProviderHealth();
    expect(health.delivered).toMatchObject({ observed: false, code: 'notify.delivered_unobserved' });
    expect(health.email.configured).toBe(false);
    expect(health.email.code).toBe('notify.email_gateway_unconfigured');
    expect(health.push.code).toBe('notify.push_gateway_unconfigured');
    expect(
      providerHealth({ NOTIFY_EMAIL_GATEWAY_URL: 'https://mail.example', NOTIFY_EMAIL_GATEWAY_TOKEN: 'x'.repeat(16) }).email,
    ).toMatchObject({
      configured: true,
      probed: false,
      code: 'notify.provider_probe_unconfigured',
    });
  });
});
