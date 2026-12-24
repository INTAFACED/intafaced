import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { type NotificationChannel, type OutboundMessage } from '../channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from '../channels/gateway.js';
import { ChannelRegistry } from '../channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from '../channel-store.js';
import { NotifyService } from '../notify-service.js';
import { NotificationDispatcher } from '../dispatch.js';
import { createNotifyRouter } from '../router.js';
import { MemoryNotifyStore } from '../store.js';
import { MemoryMuteStore } from './mute.js';
import { MemoryCommandLog } from './account.js';
import { CategoryPrefs, type CategoryPrefStore, type StoredChannel, type SwitchableCategory } from './categories.js';
import { planOutOfApp } from './gate.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'notify-prefs-acceptance-edge-secret-value';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

function principal(userId: string, scopes: string[]): Principal {
  return {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes,
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
}

function signed(userId: string) {
  const raw = encodePrincipal(principal(userId, ['notify:read', 'notify:write']));
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: `req-${userId}`,
  });
}

class SpyChannel implements NotificationChannel {
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  constructor(readonly channel: 'email' | 'push' | 'sms') {}
  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    return { reference: `ref-${this.sent.length}` };
  }
}

function registry(email: SpyChannel): ChannelRegistry {
  return new ChannelRegistry([
    new InAppChannel(),
    email,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
}

class CategoryRows implements CategoryPrefStore {
  private readonly rows = new Map<string, { category: SwitchableCategory; channel: StoredChannel; enabled: boolean }>();
  async get(userId: string, category: SwitchableCategory, channel: StoredChannel) {
    return this.rows.get(`${userId}:${category}:${channel}`)?.enabled !== false;
  }
  async list(userId: string) {
    return [...this.rows].filter(([key]) => key.startsWith(`${userId}:`)).map(([, row]) => row);
  }
  async set(userId: string, category: SwitchableCategory, channel: StoredChannel, enabled: boolean) {
    const changed = (await this.get(userId, category, channel)) !== enabled;
    this.rows.set(`${userId}:${category}:${channel}`, { category, channel, enabled });
    return { changed };
  }
}

function harness() {
  const spy = new SpyChannel('email');
  const channels = registry(spy);
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const categories = new CategoryPrefs(new CategoryRows(), new MemoryCommandLog(), () => channels.status());
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    mutePrefsOf: (userId) => new MemoryMuteStore().get(userId),
    planOutOfApp: planOutOfApp(categories),
  });
  const notify = new NotifyService(
    store,
    { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'notify-prefs-pepper' },
    { targets, deliveries, channels, dispatcher, categories },
  );
  const router = createNotifyRouter(notify);
  return {
    notify,
    spy,
    targets,
    caller: router.createCaller(signed(USER)),
    other: router.createCaller(signed(OTHER)),
  };
}

async function confirmEmail(h: ReturnType<typeof harness>) {
  await h.targets.upsert({
    userId: USER,
    channel: 'email',
    address: 'owner@example.com',
    locale: 'en',
    verifyTokenHash: 'ab'.repeat(32),
    verifyExpiresAt: new Date('2026-12-01T00:00:00.000Z'),
  });
  await h.targets.markVerified(USER, 'email', 'ab'.repeat(32), new Date('2026-01-01T00:00:00.000Z'));
}

describe('category choices', () => {
  it('mutes a normal notice on that channel, still delivers a critical one, and hides another account', async () => {
    const h = harness();
    await confirmEmail(h);

    const cell = (rows: readonly { category: string; channel: string }[], channel: string) =>
      rows.find((row) => row.category === 'orders' && row.channel === channel);
    const before = await h.caller.notify.categoryPrefs();
    expect(before).toHaveLength(24);
    expect(cell(before, 'email')).toMatchObject({ enabled: true, configured: true });
    expect(cell(before, 'push')).toMatchObject({ enabled: true, configured: false });
    expect(cell(before, 'in_app')).toMatchObject({ enabled: true, configured: true });

    const muted = await h.caller.notify.setCategoryPref({
      category: 'orders',
      channel: 'email',
      enabled: false,
      clientRequestId: 'category-mute-1',
    });
    expect(cell(muted.rows, 'email')).toMatchObject({ enabled: false });

    const replay = await h.caller.notify.setCategoryPref({
      category: 'orders',
      channel: 'email',
      enabled: true,
      clientRequestId: 'category-mute-1',
    });
    expect(cell(replay.rows, 'email')).toMatchObject({ enabled: false });
    expect(await h.caller.notify.categoryPrefs()).toEqual(replay.rows);

    expect(cell(await h.other.notify.categoryPrefs(), 'email')).toMatchObject({ enabled: true });

    const normal = await h.notify.create({
      userId: USER,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'fill-category-mute',
    });
    expect(normal.dispatch?.outcomes.find((row) => row.channel === 'email')).toMatchObject({
      status: 'refused',
      code: 'channel.muted',
    });
    expect(h.spy.sent).toHaveLength(0);

    const critical = await h.notify.create({
      userId: USER,
      kind: 'trade.position.liquidated',
      titleKey: 'notify.trade.position.liquidated.title',
      bodyKey: 'notify.trade.position.liquidated.body',
      severity: 'critical',
      sourceSubject: 'intafaced.trade.position.liquidated',
      sourceIdempotencyKey: 'liq-category-critical',
    });
    expect(critical.dispatch?.outcomes.find((row) => row.channel === 'email')).toMatchObject({ status: 'accepted' });
    expect(h.spy.sent).toHaveLength(1);
  });
});
