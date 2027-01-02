import { MemoryEventBus, nakBackoffMs, PROTECTED_ACCOUNT_WARNINGS } from '@intafaced/events';
import { en, isMessageKey } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { OUT_OF_APP_CHANNELS, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { InAppChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '0x00000000000000000000000000000000000A11cE';

// Catches: a theft under way on somebody's protected account that reaches them as a blank notice, as one they had muted, or twice.
it('every warning about a protected account reaches the person once, in words, and can’t be muted', async () => {
  const store = new MemoryNotifyStore();
  const bus = new MemoryEventBus('svc-protocol');
  await subscribeNotificationEvents(bus, new NotifyService(store));
  for (const warning of [...PROTECTED_ACCOUNT_WARNINGS, ...PROTECTED_ACCOUNT_WARNINGS]) {
    const from = ['daily_changed', 'allowance_given', 'all_stopped', 'owner_changed', 'unfollowed', 'left_out'].includes(warning)
      ? null
      : '2027-01-16T08:00:00.000Z';
    await bus.publish(
      'protocolProtectedAccountWarned',
      { userId: ALICE, chainId: 84_532, account: ACCOUNT, warning, from, warningKey: `protected-account:${warning}` },
      { idempotencyKey: crypto.randomUUID() },
    );
  }
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items.map((one) => one.kind).sort()).toEqual(PROTECTED_ACCOUNT_WARNINGS.map((one) => `protocol.protected_account.${one}`).sort());
  for (const one of items) {
    expect(one.severity).toBe('critical');
    expect([one.titleKey, one.bodyKey].every(isMessageKey), one.kind).toBe(true);
    const words = String(en[one.bodyKey as keyof typeof en]);
    // Somebody who isn't shown it any more finds it again by its whole address, which the page takes. A short one it refuses.
    expect(words).toContain(one.kind.endsWith('.left_out') ? '{address}' : '{account}');
    expect(words.includes('{from}'), one.kind).toBe(one.params.from !== '');
    expect([one.params.account, one.params.address]).toEqual(['0x0000…11cE', ACCOUNT]);
    if (one.params.from !== '') expect(one.params.from).toBe('16 January 2027 at 08:00 UTC');
  }
});

// Catches: a warning that the bus gives up on after half a minute, because the notices' database was away for that long.
it('a warning is tried again for a day, and not five times', async () => {
  const tries = new Map<string, number | undefined>();
  const bus = new MemoryEventBus('svc-protocol');
  const subscribe = bus.subscribe.bind(bus);
  bus.subscribe = (name, handler, opts) => {
    tries.set(opts.durable, opts.maxDeliver);
    return subscribe(name, handler, opts);
  };
  await subscribeNotificationEvents(bus, new NotifyService(new MemoryNotifyStore()));
  const most = tries.get('notify-protected-account-warned') ?? 5;
  expect(most * nakBackoffMs(most)).toBeGreaterThanOrEqual(86_400_000);
});

// Catches: a thief at somebody's money of whom their phone says nothing, a friend's or an heir's phone that rings for it, and an address or an amount on a
// screen that anybody can read.
it('reaches the owner’s own devices with the app closed, once, and nobody else’s', async () => {
  const sent: OutboundMessage[] = [];
  const out = OUT_OF_APP_CHANNELS.map((channel): NotificationChannel => ({
    channel,
    unavailableReason: null,
    deliver: async (message) => (sent.push(message), { reference: null }),
  }));
  const [targets, deliveries, now] = [new MemoryTargetStore(), new MemoryDeliveryStore(), new Date()];
  for (const userId of [ALICE, BOB]) {
    const verifyExpiresAt = new Date(now.getTime() + 60_000);
    const address = JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${userId}`, keys: { p256dh: 'p', auth: 'a' } });
    await targets.upsert({ userId, channel: 'push', address, locale: 'en', verifyTokenHash: 'hash', verifyExpiresAt, signIn: 'here' });
    await targets.markVerified(userId, 'push', 'hash', now);
  }
  const channels = new ChannelRegistry([new InAppChannel(), ...out]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 1,
    outOfAppEnabled: true,
    liveSignIns: async () => new Set(['here']),
    takenBackAt: async () => null,
  });
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-protocol')];
  await subscribeNotificationEvents(bus, new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher }));
  const say = (userId: string, warning: (typeof PROTECTED_ACCOUNT_WARNINGS)[number], own: { own?: true }) =>
    bus.publish(
      'protocolProtectedAccountWarned',
      { userId, chainId: 84_532, account: ACCOUNT, warning, ...own, from: '2027-01-16T08:00:00.000Z', warningKey: `${userId}:${warning}` },
      { idempotencyKey: crypto.randomUUID() },
    );
  // Twice, as after a restart.
  for (const warning of [...PROTECTED_ACCOUNT_WARNINGS, ...PROTECTED_ACCOUNT_WARNINGS]) {
    await say(ALICE, warning, { own: true });
    await say(BOB, warning, {});
  }
  // A silence is a reminder, and the heir who comes forward is told. Whoever isn't in it any more owns nothing there.
  const rings = PROTECTED_ACCOUNT_WARNINGS.filter((one) => one !== 'silence' && one !== 'left_out');
  expect(sent.map(({ userId, kind }) => [userId, kind]).sort()).toEqual(
    rings.map((one) => [ALICE, `protocol.protected_account.own.${one}`]).sort(),
  );
  for (const { title, body, quiet, tag, ...all } of sent) {
    // The device writes the time in its own, and a press leads to the request with its Stop. What left that page is told in the messages.
    if (body.includes('UTC')) expect(all.moment).toEqual({ text: '16 January 2027 at 08:00 UTC', at: Date.parse('2027-01-16T08:00:00Z') });
    const gone = /\.(owner_changed|unfollowed)$/.test(all.kind);
    expect(all.href, all.kind).toBe(gone ? null : '/uc/account?kept=protect');
    expect(title.length, title).toBeLessThan(46);
    expect(`${title} ${body} ${JSON.stringify([quiet, tag, all.href])}`).not.toMatch(/0x|\{|notify\.|…|\d (USDC|USDT|ETH)|\$/);
  }
  // In the app both read all of it, the friend too.
  const { items } = await store.list({ userId: BOB, limit: 50, unreadOnly: false });
  expect(items).toHaveLength(PROTECTED_ACCOUNT_WARNINGS.length);
  // That page shows somebody their own money, and a friend has none there.
  expect(items.map(({ href }) => href)).toEqual(items.map(() => null));
});
