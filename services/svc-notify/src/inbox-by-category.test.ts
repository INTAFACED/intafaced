import { describe, expect, it } from 'vitest';
import type { NotificationChannel, OutboundMessage } from './channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher } from './dispatch.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';
import { MemoryCommandLog } from './preferences/account.js';
import { CategoryPrefs, type CategoryPrefStore, type StoredChannel, type SwitchableCategory } from './preferences/categories.js';
import { MemoryMuteStore } from './preferences/mute.js';

const PERSON = '66666666-6666-4666-8666-6666666666d6';

class MemoryCategoryStore implements CategoryPrefStore {
  private readonly rows = new Map<string, { category: SwitchableCategory; channel: StoredChannel; enabled: boolean }>();
  async get(_userId: string, category: SwitchableCategory, channel: StoredChannel) {
    return this.rows.get(`${category}:${channel}`)?.enabled !== false;
  }
  async list() {
    return [...this.rows.values()];
  }
  async set(_userId: string, category: SwitchableCategory, channel: StoredChannel, enabled: boolean) {
    this.rows.set(`${category}:${channel}`, { category, channel, enabled });
    return { changed: true };
  }
}

class SpyEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    return { reference: `ref-${this.sent.length}` };
  }
}

async function wired() {
  const email = new SpyEmail();
  const channels = new ChannelRegistry([
    new InAppChannel(),
    email,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const store = new MemoryNotifyStore();
  const targets = new MemoryTargetStore();
  const deliveries = new MemoryDeliveryStore();
  const categories = new CategoryPrefs(new MemoryCategoryStore(), new MemoryCommandLog(), () => channels.status());
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    mutePrefsOf: (userId) => new MemoryMuteStore().get(userId),
    loadNotification: (userId, notificationId) => store.findById(userId, notificationId),
  });
  const notify = new NotifyService(
    store,
    { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'inbox-by-category-pepper' },
    { targets, deliveries, channels, dispatcher, categories },
  );
  return { notify, categories, store };
}

const update = (kind: string, key: string) => ({
  userId: PERSON,
  kind,
  titleKey: `notify.${kind}.title`,
  bodyKey: `notify.${kind}.body`,
  sourceSubject: `intafaced.${kind}`,
  sourceIdempotencyKey: key,
  outOfApp: false,
});

describe('the inbox column of What reaches you, by category', () => {
  // Catches: the inbox column drawn as a row of locks, every category but Security fixed on for the inbox.
  it('switches the inbox off for a category but Security, which stays fixed on', async () => {
    const { categories } = await wired();
    const rows = await categories.rows(PERSON);
    const inbox = rows.filter((row) => row.channel === 'in_app');
    expect(inbox.map((row) => [row.category, row.locked])).toEqual([
      ['security', true],
      ['orders', false],
      ['price_alerts', false],
      ['promotions', false],
      ['news', false],
      ['status', false],
    ]);
    const saved = await categories.set(PERSON, {
      category: 'orders',
      channel: 'in_app',
      enabled: false,
      clientRequestId: 'orders-inbox-off',
    });
    expect(saved.locked).toBe(false);
    expect(saved.rows.find((row) => row.category === 'orders' && row.channel === 'in_app')?.enabled).toBe(false);
    const refused = await categories.set(PERSON, {
      category: 'security',
      channel: 'in_app',
      enabled: false,
      clientRequestId: 'sec-inbox-off',
    });
    expect(refused.locked).toBe(true);
    expect(refused.rows.find((row) => row.category === 'security' && row.channel === 'in_app')?.enabled).toBe(true);
  });

  // Catches: an inbox switch that saves but changes nothing, or that also drops Security; the store query decides it.
  it('keeps an update in a category switched off for the inbox out of the list and the unread count, and Security still lands', async () => {
    const { notify, categories } = await wired();
    await notify.create(update('trade.fill', 'fill-before'));
    await categories.set(PERSON, { category: 'orders', channel: 'in_app', enabled: false, clientRequestId: 'orders-inbox-off' });
    const hidden = await notify.create(update('trade.fill', 'fill-after'));
    await notify.create(update('identity.device.approved', 'device-after'));
    expect(hidden.inserted).toBe(true);
    const listed = (await notify.list({ userId: PERSON, limit: 20, unreadOnly: false })).items;
    expect(listed.map((row) => row.sourceIdempotencyKey).sort()).toEqual(['device-after', 'fill-before']);
    expect(await notify.unreadCount(PERSON)).toBe(2);
    expect(await notify.findBySource(PERSON, 'intafaced.trade.fill', 'fill-after')).not.toBeNull();
    await categories.set(PERSON, { category: 'orders', channel: 'in_app', enabled: true, clientRequestId: 'orders-inbox-on' });
    await notify.create(update('trade.fill', 'fill-back'));
    expect((await notify.list({ userId: PERSON, limit: 20, unreadOnly: true })).items).toHaveLength(3);
  });
});
