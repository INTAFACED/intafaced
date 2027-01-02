import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { en } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import {
  isPushAllowedKind,
  isPushAlwaysKind,
  OUT_OF_APP_CHANNELS,
  type NotificationChannel,
  type OutboundMessage,
  type OutOfAppChannel,
} from './channels/channel.js';
import { InAppChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { renderInboxCopy, renderQuiet } from './channels/render.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { categoryFromKind } from './preferences/categories.js';
import { MemoryNotifyStore } from './store.js';
import { toldOnTelegram } from './telegram/told.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-31T14:00:00.000Z';
const BOB = '22222222-2222-4222-8222-222222222222';

// Catches: a notice without words, one that shows an amount to whoever hides them, and a warning that whoever has the phone can switch off.
it('says that money came and that a limit was raised, each once and in words', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-money')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const say = (more: Partial<PayloadOf<'moneyNotice'>>) => {
    const payload = { noticeKey: 'got:1', userId: ALICE, kind: 'got' as const, amount: '24.5', holdsFrom: null, at: AT, ...more };
    return bus.publish('moneyNotice', payload, { idempotencyKey: crypto.randomUUID() });
  };
  await say({});
  await say({});
  await say({ noticeKey: 'back:1', kind: 'came_back', amount: '1000' });
  await say({ noticeKey: 'limit:1', kind: 'higher_limit', amount: '500', holdsFrom: '2027-01-01T14:05:00.000Z' });
  await say({ noticeKey: 'limit:2', kind: 'higher_limit', amount: null, holdsFrom: '2027-01-01T14:05:00.000Z' });
  await say({ noticeKey: 'on:1', kind: 'payments_on', amount: null });
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  const words = items.map((one) => renderInboxCopy(one, 'en'));
  expect(words.map(({ title }) => title).sort()).toEqual(
    [
      '$1,000.00 came back to you',
      'Payments from your wallet go again',
      'You got $24.50',
      'Your limit for a day goes up',
      'Your limit for a day goes up',
    ].sort(),
  );
  const bodies = words.map(({ body }) => body).join('\n');
  expect(bodies).toContain('From 2027-01-01 14:05 (UTC) up to $500.00 a day can leave your wallet.');
  expect(bodies).toContain('From 2027-01-01 14:05 (UTC) there is no limit for a day.');
  expect(bodies).not.toMatch(/\{|notify\./);
  expect(items.every(({ titleKey }) => titleKey in en)).toBe(true);
  const got = items.find(({ kind }) => kind === 'money.got');
  expect(got && renderQuiet(got, 'en')?.title).toBe('You got $••••');
  // Which notices may reach a phone is a decision of its own. Of these it is the one that can still be stopped, and no setting silences it.
  expect([...new Set(items.filter(({ kind }) => isPushAllowedKind(kind)).map(({ kind }) => kind))]).toEqual(['money.guard.higher_limit']);
  const limit = items.find(({ kind, params }) => kind === 'money.guard.higher_limit' && params.amount === '500.00');
  expect(isPushAlwaysKind('money.guard.higher_limit')).toBe(true);
  // The device puts its own time where these words name one.
  expect(limit && renderInboxCopy(limit, 'en').body).toContain(String(limit?.params.from));
  expect(limit?.params.fromAt).toBe('2027-01-01T14:05:00.000Z');
  expect(limit && renderQuiet(limit, 'en')?.body).toContain('up to $•••• a day');
  const guards = items.filter(({ kind }) => kind.startsWith('money.guard.'));
  expect(guards.map(({ href, severity }) => [href, severity])).toEqual(Array(3).fill(['/my/limits', 'action']));
  expect(guards.every(({ kind }) => categoryFromKind(kind) === 'security')).toBe(true);
  expect(categoryFromKind('money.got')).toBe('orders');
});

// Catches: whoever has the phone and mutes the word that the limit goes up, and one that reaches a device that was removed or signed out, or somebody else.
it('tells of a higher limit on every way that stands, whatever was muted, and on none that was removed, replaced or signed out', async () => {
  const sent: OutboundMessage[] = [];
  const out = OUT_OF_APP_CHANNELS.map((channel): NotificationChannel => ({
    channel,
    unavailableReason: null,
    deliver: async (message) => (sent.push(message), { reference: null }),
  }));
  const [targets, deliveries] = [new MemoryTargetStore(), new MemoryDeliveryStore()];
  const device = (name: string) =>
    JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p', auth: 'a' } });
  const add = async (userId: string, channel: OutOfAppChannel, address: string, signIn: string | null = null) => {
    const [verifyTokenHash, now] = [crypto.randomUUID(), new Date()];
    const verifyExpiresAt = new Date(now.getTime() + 60_000);
    await targets.upsert({ userId, channel, address, locale: 'en', verifyTokenHash, verifyExpiresAt, signIn });
    await targets.markVerified(userId, channel, verifyTokenHash, now);
  };
  const channels = new ChannelRegistry([new InAppChannel(), ...out]);
  const live = new Set(['phone', 'laptop', 'tablet', 'new', 'theirs']);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 1,
    outOfAppEnabled: true,
    liveSignIns: async () => live,
    takenBackAt: async () => null,
    mutePrefsOf: () => ({ muted: new Set(['push', 'email', 'sms'] as const) }),
    planOutOfApp: async () => 'muted',
    recipientHealth: { quarantineOf: async () => ({ reason: 'held' }), record: async () => undefined },
  });
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-money')];
  await subscribeNotificationEvents(bus, new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher }));

  await add(ALICE, 'push', device('phone'), 'phone');
  await add(ALICE, 'push', device('laptop'), 'laptop');
  await add(ALICE, 'push', device('tablet'), 'tablet');
  await add(ALICE, 'push', device('sold'), 'laptop');
  await add(ALICE, 'email', 'old@example.com');
  await add(BOB, 'push', device('bob'), 'theirs');
  // Removed by hand, signed out, replaced, and one whose device is somebody else's by now.
  await targets.remove(ALICE, 'push', 'https://fcm.googleapis.com/fcm/send/phone');
  live.delete('laptop');
  await add(ALICE, 'email', 'new@example.com');
  await add(BOB, 'push', device('sold'), 'theirs');
  await add(ALICE, 'push', device('new'), 'new');

  const say = (kind: 'higher_limit' | 'payments_on', noticeKey: string) =>
    bus.publish(
      'moneyNotice',
      { noticeKey, userId: ALICE, kind, amount: kind === 'higher_limit' ? '5000' : null, holdsFrom: '2027-01-03T14:05:00.000Z', at: AT },
      { idempotencyKey: crypto.randomUUID() },
    );
  await say('higher_limit', 'limit:1');
  const nameOf = ({ address }: OutboundMessage) => /send\/([a-z]+)/.exec(address)?.[1] ?? address;
  expect(sent.map(nameOf).sort()).toEqual(['new', 'new@example.com', 'tablet']);
  for (const one of sent) expect(one).toMatchObject({ userId: ALICE, href: '/my/limits', body: expect.stringContaining('$5,000.00') });
  expect(sent.find((one) => nameOf(one) === 'tablet')?.moment).toEqual({
    text: '2027-01-03 14:05 (UTC)',
    at: Date.parse('2027-01-03T14:05:00Z'),
  });
  expect(sent.find((one) => nameOf(one) === 'tablet')?.quiet?.body).toContain('$••••');
  // Every other notice still does what the settings say.
  sent.length = 0;
  await say('payments_on', 'on:1');
  expect(sent).toEqual([]);
});

// Catches: a seller who isn't told that their sales go elsewhere, or reads it where they can't stop it, or whoever holds their phone switching it off.
it('tells only the seller that their sales go to another wallet, from when, on every way, and opens where one press stops it', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-get-paid')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const say = (noticeKey: string, kind: 'paid_into_asked' | 'paid_into_counts' | 'links_paused', holdsFrom: string | null = null) =>
    bus.publish(
      'moneyNotice',
      { noticeKey, userId: ALICE, kind, amount: null, holdsFrom, at: AT },
      { idempotencyKey: crypto.randomUUID() },
    );
  for (const _ of [1, 2]) await say('into:1:asked', 'paid_into_asked', '2027-01-03T10:05:00.000Z');
  await say('into:1:counts', 'paid_into_counts');
  await say('paused:1', 'links_paused');
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  const of = (kind: string) => items.filter((one) => one.kind === `money.guard.${kind}`);
  expect(of('paid_into_asked').map((one) => renderInboxCopy(one, 'en'))).toEqual([
    {
      title: 'Your sales go to another wallet from 2027-01-03 10:05 (UTC)',
      body: 'Until then your links pay the wallet you have now. If this wasn’t you, stop it and freeze your account.',
    },
  ]);
  expect(items.map((one) => renderInboxCopy(one, 'es')).every(({ title, body }) => !/\{|notify\./.test(title + body))).toBe(true);
  expect(items.map(({ href, severity }) => [href, severity])).toEqual(Array(3).fill(['/my/get-paid/into', 'action']));
  expect(items.every(({ kind }) => categoryFromKind(kind) === 'security')).toBe(true);
  expect(
    items
      .filter(({ kind }) => isPushAlwaysKind(kind))
      .map(({ kind }) => kind)
      .sort(),
  ).toEqual(['money.guard.paid_into_asked', 'money.guard.paid_into_counts']);
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});

// Catches: somebody at a till whose question nobody hears of in time, or hears of twice, and an amount on the screen of whoever hides them.
it('tells only the owner of a shared card that a payment waits for their yes, once, also with fills switched off', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-money')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  for (const _ of [1, 2])
    await bus.publish(
      'moneyNotice',
      { noticeKey: 'asks:spend:1:0', userId: ALICE, kind: 'card_asks', amount: '50', holdsFrom: null, at: AT },
      { idempotencyKey: crypto.randomUUID() },
    );
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items.map(({ href, severity }) => [href, severity])).toEqual([['/my/card', 'action']]);
  const [one] = items;
  expect(one && renderInboxCopy(one, 'en')).toEqual({
    title: '$50.00 waits for your yes',
    body: 'Somebody wants to pay with a card you shared. Without an answer within five minutes, nothing is paid.',
  });
  expect(one && renderQuiet(one, 'en')?.title).toBe('$•••• waits for your yes');
  expect(one && isPushAlwaysKind(one.kind)).toBe(true);
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});

// Catches: a rent that didn’t go out and nobody heard of, one told twice after a restart or to somebody else, and a name or an amount on a locked screen.
it('tells only the owner of a bill that it didn’t go out, once, and opens its receipt', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-bank')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const [rent, now] = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
  const say = (billId: string, scheduled: boolean) =>
    bus.publish(
      'billExpired',
      { billId, userId: ALICE, scheduled, dueAt: AT, expiredAt: '2027-01-01T14:00:00.000Z' },
      { idempotencyKey: crypto.randomUUID() },
    );
  await say(rent, true);
  await say(rent, true);
  await say(now, false);
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  const of = (billId: string) => items.filter(({ href }) => href === `/my/pay/invoice/${billId}`);
  expect(items).toHaveLength(2);
  expect(of(rent).map((one) => renderInboxCopy(one, 'en'))).toEqual([
    { title: 'A scheduled bill didn’t go out', body: 'Check the payment.' },
  ]);
  expect(of(now).map((one) => renderInboxCopy(one, 'en').title)).toEqual(['A bank payment didn’t go out']);
  // The same words everywhere, so there is nothing a phone would have to hide. Switching fills off doesn’t silence it.
  expect(items.every((one) => renderQuiet(one, 'en') === null && isPushAlwaysKind(one.kind))).toBe(true);
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});

// Catches: a guest who waits at the till while the owner hears nothing, hears it twice, or opens the wrong shop, and an amount on a hidden screen.
it('tells only the owner that a cashier asks for a refund, once, and opens that sale', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-bank')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const [askId, saleId] = [crypto.randomUUID(), crypto.randomUUID()];
  const ask = { askId, userId: ALICE, saleId, cashier: 'Ketut', amount: 'Rp 405,000', dollars: false };
  for (const _ of [1, 2]) await bus.publish('shopRefundAsked', ask, { idempotencyKey: crypto.randomUUID() });
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items.map((one) => [renderInboxCopy(one, 'en').body, one.href, one.severity])).toEqual([
    ['Ketut asks to give Rp 405,000 of a sale back. Only you can do it. Nothing has gone back yet.', `/my/shop/${saleId}`, 'action'],
  ]);
  expect(renderQuiet(items[0]!, 'en')?.body).toBe('Ketut asks to give •••• of a sale back. Only you can do it. Nothing has gone back yet.');
  expect(isPushAlwaysKind(items[0]!.kind)).toBe(true);
  await bus.publish('shopRefundAsked', { ...ask, askId: crypto.randomUUID(), dollars: true }, { idempotencyKey: crypto.randomUUID() });
  expect((await store.list({ userId: ALICE, limit: 50, unreadOnly: false })).items.map(({ href }) => href)).toContain(`/my/till/${saleId}`);
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});

// Catches: a shop owner who never hears of a sticker over their own code, hears it with every scan, or hears of somebody else's shop.
it('tells only the owner of a shop that its name stands over another number, once for each number', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-bank')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  for (const number of ['ID0000000000005', 'ID0000000000005', 'ID0000000000006'])
    await bus.publish(
      'otherShopNumber',
      { userId: ALICE, name: 'Simulated Kopi Satu', number, yours: 'ID9000000000001' },
      { idempotencyKey: crypto.randomUUID() },
    );
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items.map((one) => renderInboxCopy(one, 'en').body).sort()).toEqual(
    ['0005', '0006'].map(
      (end) =>
        `Somebody scanned a code that says “Simulated Kopi Satu” and pays a number ending in ${end}. Yours ends in 0001. If it stands at your till, take it away.`,
    ),
  );
  expect(items.every(({ kind }) => isPushAlwaysKind(kind))).toBe(true);
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});

// Catches: a bill of thousands to somebody new that its owner never hears of, hears of without a way to stop it, or that whoever holds their phone can silence.
it('tells only the owner of a bill to somebody new, whatever was muted or switched off, and opens where one press stops it', async () => {
  const sent: OutboundMessage[] = [];
  const out = OUT_OF_APP_CHANNELS.map((channel): NotificationChannel => ({
    channel,
    unavailableReason: null,
    deliver: async (message) => (sent.push(message), { reference: null }),
  }));
  const [targets, deliveries] = [new MemoryTargetStore(), new MemoryDeliveryStore()];
  for (const [userId, name] of [
    [ALICE, 'phone'],
    [ALICE, 'laptop'],
    [BOB, 'theirs'],
  ] as const) {
    const [verifyTokenHash, now] = [crypto.randomUUID(), new Date()];
    const address = JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p', auth: 'a' } });
    const verifyExpiresAt = new Date(now.getTime() + 60_000);
    await targets.upsert({ userId, channel: 'push', address, locale: 'en', verifyTokenHash, verifyExpiresAt, signIn: name });
    await targets.markVerified(userId, 'push', verifyTokenHash, now);
  }
  const channels = new ChannelRegistry([new InAppChannel(), ...out]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 1,
    outOfAppEnabled: true,
    liveSignIns: async () => new Set(['phone', 'laptop', 'theirs']),
    takenBackAt: async () => null,
    mutePrefsOf: () => ({ muted: new Set(['push', 'email', 'sms'] as const) }),
    planOutOfApp: async () => 'muted',
    recipientHealth: { quarantineOf: async () => ({ reason: 'held' }), record: async () => undefined },
  });
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-bank')];
  await subscribeNotificationEvents(bus, new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher }));
  const billId = '55555555-5555-4555-8555-555555555555';
  const bill = { billId, userId: ALICE, name: 'Made-up landlord', amount: '5000', assetId: 'USDC', setUpAt: AT };
  for (const _ of [1, 2])
    await bus.publish('billToNewPayee', { ...bill, leavesAt: '2027-01-03T14:05:00.000Z' }, { idempotencyKey: crypto.randomUUID() });
  // One more for a device carries the key of the first, and the gateway sends it once.
  expect(new Set(sent.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(2);
  expect(sent.every(({ userId, href }) => userId === ALICE && href === `/my/pay/stop/${billId}`)).toBe(true);
  const [one] = sent;
  expect(one).toMatchObject({
    title: 'New bill of 5,000.00 USDC',
    moment: { text: '2027-01-03 14:05 (UTC)', at: Date.parse('2027-01-03T14:05:00Z') },
  });
  expect(one?.body).toContain(one?.moment?.text);
  // A locked screen shows no name, and no amount to whoever hides them.
  expect(one?.body).not.toContain('landlord');
  expect(one?.quiet?.title).toBe('New bill of •••• USDC');
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items).toHaveLength(1);
  const chat = toldOnTelegram(items[0]!)?.text;
  expect(chat).toContain('New recipient or larger amount. It leaves on 2027-01-03 14:05 (UTC) at the earliest.');
  expect(chat).not.toContain('landlord');
  // The chat gets the page that stops it, and the address of no page where nobody said where the app is.
  expect(toldOnTelegram(items[0]!, 'https://app.example')?.text.endsWith(`\nhttps://app.example/my/pay/stop/${billId}`)).toBe(true);
  expect(toldOnTelegram(items[0]!)?.text).not.toContain('/my/pay');
  // No setting of a category takes it out of the inbox, from which the chat reads too.
  expect(categoryFromKind('bank.bill.new_payee')).toBe('security');
  expect((await store.list({ userId: BOB, limit: 50, unreadOnly: false })).items).toEqual([]);
});
