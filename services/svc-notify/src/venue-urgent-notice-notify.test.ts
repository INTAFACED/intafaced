import {
  MemoryEventBus,
  type PayloadOf,
  type Payload,
  payDepositCreditPosted,
  strategyPermissionEnds,
  strategyRunEnded,
} from '@intafaced/events';
import { describe, expect, it, vi } from 'vitest';
import { en } from '@intafaced/i18n';
import { partial } from '@intafaced/service-kit/testing';
import { deviceOf, MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { ChannelDeliveryError, ChannelRefusal, type NotificationChannel, type OutboundMessage } from './channels/channel.js';
import { InAppChannel } from './channels/gateway.js';
import { ChannelRegistry, channelsFromEnv } from './channels/registry.js';
import type { LiveSignIns } from './device-hearing.js';
import { NotificationDispatcher, tagOf } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService, type CreateResult } from './notify-service.js';
import { MemoryCommandLog } from './preferences/account.js';
import { CategoryPrefs, type CategoryPrefStore } from './preferences/categories.js';
import { planOutOfApp } from './preferences/gate.js';
import { renderInboxCopy, renderNotification, renderQuiet } from './channels/render.js';
import { EMPTY_MUTE_PREFS, type ChannelMutePrefs } from './preferences/mute.js';
import { pushKeyPolicy } from './push-key.js';
import { MemoryNotifyStore, type Notification } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
/** The sign-in a device hears for in these tests. */
const HERE = '55555555-5555-4555-8555-555555555555';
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

async function setup(muteByUser: Record<string, ChannelMutePrefs> = {}, liveSignIns: LiveSignIns = async () => new Set([HERE])) {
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
    liveSignIns,
    takenBackAt: async () => null,
    mutePrefsOf: (userId) => muteByUser[userId] ?? EMPTY_MUTE_PREFS,
  });
  const notify = new NotifyService(store, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  return { push, email, sms, store, targets, deliveries, dispatcher, notify, bus };
}

async function verifyTarget(
  targets: MemoryTargetStore,
  input: { userId: string; channel: 'push' | 'email' | 'sms'; address: string; signIn?: string | null },
) {
  const now = new Date();
  await targets.upsert({
    signIn: HERE,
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

const makeNote = (id: string): Notification => ({
  id,
  userId: ALICE,
  kind: 'trade.fill',
  titleKey: 'notify.trade.fill.title',
  bodyKey: 'notify.trade.fill.body',
  params: {},
  href: null,
  severity: 'info',
  readAt: null,
  sourceSubject: 's',
  sourceIdempotencyKey: 'k',
  createdAt: new Date(),
});

describe('every device that said yes', () => {
  const PHONE = JSON.stringify({ endpoint: 'https://web.push.apple.com/phone', keys: { p256dh: 'p', auth: 'a' } });
  const LAPTOP = JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/laptop', keys: { p256dh: 'q', auth: 'b' } });
  const both = async () => {
    const all = await setup();
    await verifyTarget(all.targets, { userId: ALICE, channel: 'push', address: PHONE });
    await verifyTarget(all.targets, { userId: ALICE, channel: 'push', address: LAPTOP });
    return all;
  };
  const heard = (push: SpyChannel) =>
    push.sent.map((m) => (m.address === PHONE ? 'phone' : m.address === LAPTOP ? 'laptop' : 'else')).sort();

  // Catches: the phone that goes silent without a word as soon as the laptop says yes.
  it('hears one danger once, under a key of its own, and a new device that is only asked silences none', async () => {
    const { push, targets, bus } = await both();
    await targets.upsert({
      userId: ALICE,
      channel: 'push',
      address: 'https://push.example.invalid/third',
      locale: 'en',
      verifyTokenHash: 'x',
      verifyExpiresAt: new Date(Date.now() + 60_000),
    });
    expect(await targets.unverifiedChannels(ALICE)).toEqual([]);
    await bus.publish('venueUrgentNotice', makeUrgent());
    await bus.publish('venueUrgentNotice', makeUrgent());
    expect(new Set(push.sent.map((m) => m.idempotencyKey)).size).toBe(2);
    expect([...new Set(heard(push))]).toEqual(['laptop', 'phone']);
    expect(push.sent.every((m) => m.at instanceof Date)).toBe(true);
  });

  it('ends one device alone: switched off there, or gone at its push service', async () => {
    const { push, targets, notify, bus } = await both();
    expect(await notify.listTargets(ALICE)).toMatchObject([{ devices: [deviceOf(LAPTOP), deviceOf(PHONE)] }]);
    expect(await notify.removeTarget(BOB, 'push', deviceOf(PHONE))).toBe(false);
    expect(await notify.removeTarget(ALICE, 'push', deviceOf(LAPTOP))).toBe(true);
    expect(await notify.listTargets(ALICE)).toMatchObject([{ address: PHONE, devices: [deviceOf(PHONE)] }]);
    await bus.publish('venueUrgentNotice', makeUrgent());
    expect(heard(push)).toEqual(['phone']);

    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: LAPTOP });
    push.sent.length = 0;
    push.nextStatus = 410;
    await bus.publish('venueUrgentNotice', makeUrgent({ alertKey: 'urgent:2' }));
    expect(heard(push)).toEqual(['laptop', 'phone']);
    expect(await notify.listTargets(ALICE)).toMatchObject([{ devices: [deviceOf(PHONE)] }]);
  });

  // Catches: one person's messages on a device that somebody else signed in on.
  it('belongs to whoever confirmed it last', async () => {
    const { push, targets, bus } = await both();
    await verifyTarget(targets, { userId: BOB, channel: 'push', address: PHONE.replace('"p"', '"new"') });
    await bus.publish('venueUrgentNotice', makeUrgent());
    expect(heard(push)).toEqual(['laptop']);
    expect((await targets.verified(ALICE)).map((t) => t.address)).toEqual([LAPTOP]);
  });

  // Catches: a device that goes on being told after its sign-in ended, and the one the person is on going silent with it.
  it('hears for the sign-in it is in, ends with it, and is named to nobody as one that hears', async () => {
    const live = new Set([HERE, 'phone-sign-in']);
    let silent = 0;
    const { push, targets, deliveries, dispatcher, notify, bus } = await setup({}, async () => (silent-- > 0 ? 'unknown' : live));
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: PHONE, signIn: 'phone-sign-in' });
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: LAPTOP });
    const ring = async (n: number) => {
      push.sent.length = 0;
      await bus.publish('venueUrgentNotice', makeUrgent({ alertKey: `urgent:follows:${n}` })).catch(() => undefined);
      return [...new Set(heard(push))];
    };
    expect(await ring(1)).toEqual(['laptop', 'phone']);

    // Nobody can say who is still signed in: none is told for now, none is thrown out, and the same message is asked for again.
    silent = 2;
    const note = makeNote('follows');
    push.sent.length = 0;
    expect((await dispatcher.dispatch(note)).retry).toBe(true);
    expect(heard(push)).toEqual([]);
    expect((await dispatcher.dispatch(note)).retry).toBe(false);
    expect(heard(push)).toEqual(['laptop', 'phone']);
    expect((await deliveries.listForNotification(note.id)).find((d) => d.channel === 'push')).toMatchObject({ status: 'accepted' });

    live.delete('phone-sign-in');
    expect(await ring(2)).toEqual(['laptop']);
    expect((await notify.listTargets(ALICE)).map((t) => t.devices)).toEqual([[deviceOf(LAPTOP)]]);

    // Ended before anything was sent: the list alone already leaves it out.
    live.delete(HERE);
    expect(await notify.listTargets(ALICE)).toEqual([]);
    expect(await ring(3)).toEqual([]);
  });

  // Catches: a device from before this was known that goes on being told, or that stays silent after the app was opened on it.
  it('tells a device that names no sign-in nothing, until it says which one it is in', async () => {
    const { push, targets, notify, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: PHONE, signIn: null });
    await bus.publish('venueUrgentNotice', makeUrgent({ alertKey: 'urgent:unnamed:1' }));
    expect(heard(push)).toEqual([]);
    // It isn't shown as one that hears either.
    expect(await notify.listTargets(ALICE)).toEqual([]);
    expect(await notify.keepDevice(BOB, deviceOf(PHONE), HERE)).toBe(false);
    expect(await notify.keepDevice(ALICE, deviceOf(PHONE), HERE)).toBe(true);
    expect((await notify.listTargets(ALICE)).map((t) => t.devices)).toEqual([[deviceOf(PHONE)]]);
    await bus.publish('venueUrgentNotice', makeUrgent({ alertKey: 'urgent:unnamed:2' }));
    expect(heard(push)).toEqual(['phone']);
  });

  it('asks a device again that gave no answer, with the same key as before', async () => {
    const { push, email, sms, targets, deliveries } = await both();
    const channels = new ChannelRegistry([new InAppChannel(), email, push, sms]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => new Set([HERE]),
      takenBackAt: async () => null,
    });
    const note = makeNote('n-1');
    const deliver = push.deliver.bind(push);
    let down = true;
    push.deliver = async (message) => {
      const answer = await deliver(message);
      if (message.address === PHONE && down) throw new ChannelDeliveryError('push', 'no answer', { retryable: true });
      return answer;
    };
    expect((await dispatcher.dispatch(note)).retry).toBe(true);
    down = false;
    expect((await dispatcher.dispatch(note)).retry).toBe(false);
    const keys = push.sent.filter((m) => m.address === PHONE).map((m) => m.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);

    // Catches: the newest device is gone for good in the very round in which the other one gave no answer, and that one is never asked again.
    down = true;
    push.sent.length = 0;
    push.nextStatus = 410;
    expect((await dispatcher.dispatch({ ...note, id: 'n-2' })).retry).toBe(true);
    expect((await targets.verified(ALICE)).map((t) => t.address)).toEqual([PHONE]);
    down = false;
    expect((await dispatcher.dispatch({ ...note, id: 'n-2' })).retry).toBe(false);
    expect(heard(push)).toEqual(['laptop', 'phone', 'phone']);
  });
});

it('says on the phone that nobody can see their trades, and what stands without us', async () => {
  const { push, targets, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/one' });
  const at = '2027-01-01T00:00:00.000Z';
  const blind = { noticeKey: 'urgent:blind:0', userId: ALICE, since: at, minutes: 16, raisedAt: at };
  await bus.publish('venueUnwatched', blind);
  await bus.publish('venueUnwatched', blind);
  expect(push.sent.map((m) => [m.tag, m.title, m.body])).toEqual([
    [
      'unwatched:29979360',
      'We can’t read your positions',
      'We couldn’t read your account for 16 minutes, so we can’t warn you. Stop losses held at the exchange still work.',
    ],
  ]);
});

// Catches: a loan's warning on somebody else's phone, the second step that takes the place of the first without a sound, and a message that hides what helps.
it('tells the owner of a loan alone how near it is, at each step under a name of its own', async () => {
  const { push, targets, store, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice' });
  await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob' });
  const at = '2027-01-01T00:00:00.000Z';
  const near = { noticeKey: 'urgent:loan:0', userId: ALICE, coin: 'BTC', price: '15,909', distancePct: '9.9', raisedAt: at };
  await bus.publish('venueLoanNear', near);
  await bus.publish('venueLoanNear', near);
  await bus.publish('venueLoanNear', { ...near, noticeKey: 'urgent:loan:0:3', distancePct: '1.1', worse: 3, coin: null, price: null });
  await bus.publish('venueLoanNear', { ...near, noticeKey: 'urgent:loan:1', distancePct: '0' });
  await bus.publish('venueUnwatched', { noticeKey: 'urgent:blind:1', userId: ALICE, since: at, minutes: 15, loan: true, raisedAt: at });
  expect(push.sent.map((m) => [m.tag, m.title, m.body])).toEqual([
    [
      'one-line:loan:near',
      'Your loan is near liquidation',
      'BTC is 9.9% from $15,909. Below that, it can be sold to repay your loan. Repaying lowers that price.',
    ],
    [
      'one-line:loan:near:3',
      'Your loan is now even nearer to liquidation',
      'Your collateral is 1.1% from liquidation. Below that, it can be sold to repay your loan. Repaying gives it more room.',
    ],
    [
      'one-line:loan:near',
      'Your loan is near liquidation',
      'Your collateral is at its liquidation price and can be sold now to repay your loan.',
    ],
    [
      'unwatched:29979360',
      'We can’t check your loan',
      'We couldn’t read your loan or the price of its collateral for 15 minutes, so we can’t warn you before a liquidation.',
    ],
  ]);
  expect(new Set(push.sent.map((m) => `${m.address} ${m.href}`))).toEqual(new Set(['https://push.example.invalid/alice /my/borrow']));
  expect((await store.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toEqual([]);
});

// Catches: a sale on somebody else's phone, two sales of which one takes the other's place, and a debt on a locked screen of somebody who hides amounts.
it('tells the owner of a loan alone what was sold, once for each sale, and in the list of what happened', async () => {
  const { push, targets, store, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice' });
  await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob' });
  const sold = {
    noticeKey: 'loan-sold:a:1',
    userId: ALICE,
    sold: [{ coin: 'BTC', amount: '0.00898701' }],
    paid: '119.32',
    before: '596.58',
    owed: '477.27',
    soldAt: '2027-01-01T00:00:00.000Z',
  };
  await bus.publish('venueLoanSold', sold);
  await bus.publish('venueLoanSold', sold);
  const all = {
    ...sold,
    noticeKey: 'loan-sold:a:2',
    sold: [...sold.sold, { coin: 'HYPE', amount: '2' }],
    paid: '477.26',
    before: '477.27',
    owed: '0.00',
  };
  await bus.publish('venueLoanSold', { ...all, soldAt: '2027-01-01T00:01:00.000Z' });
  const words = [
    'The exchange sold 0.00898701 BTC after the price fell too far. Your loan went from $596.58 to $477.27.',
    'The exchange sold 0.00898701 BTC and 2 HYPE after the price fell too far. That took the last $477.27 off your loan. You owe nothing more.',
  ];
  expect(push.sent.map((m) => [m.address, m.href, m.title, m.body])).toEqual(
    words.map((body) => ['https://push.example.invalid/alice', '/my/borrow', 'Collateral sold to repay your loan', body]),
  );
  expect(new Set(push.sent.map((m) => m.tag)).size).toBe(2);
  const { items } = await store.list({ userId: ALICE, limit: 10, unreadOnly: false });
  expect(items.map((one) => renderQuiet(one, 'en')?.body.includes('•••• after') && !/\d/.test(renderQuiet(one, 'en')!.body))).toEqual([
    true,
    true,
  ]);
  expect((await store.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toEqual([]);
});

// Catches: one of the two on somebody else's phone, where it says that the other person has a trade, and one that tells its reader to trade.
it('tells a nearer forced close and an account that can’t be read to their owner alone, and suggests no trade', async () => {
  const { push, targets, store, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice' });
  await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob' });
  const near = { danger: 'forced_close', basis: 'liquidation', cost: '120', distancePct: '1.6', worse: 3 } as const;
  await bus.publish('venueUrgentNotice', makeUrgent(near));
  const at = '2027-01-01T00:00:00.000Z';
  await bus.publish('venueUnwatched', { noticeKey: 'urgent:blind:0', userId: ALICE, since: at, minutes: 16, raisedAt: at });
  expect(push.sent.map((m) => m.address)).toEqual(Array(2).fill('https://push.example.invalid/alice'));
  expect((await store.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toEqual([]);
  for (const { title, body, href } of push.sent) {
    expect(`${title} ${body}`).not.toMatch(
      /\b(buy|sell|open a|close (it|your)|add (money|to)|go (long|short)|reduce|chance|opportunity)\b/i,
    );
    expect(href ?? '').not.toMatch(/side=|size=|order=/);
  }
});

// Catches: somebody who set a limit, closed the app and never hears that an order of theirs is still open. Or somebody else who hears it.
it('tells its owner alone which order is still open, once, and hides the size where they hide amounts', async () => {
  const { push, targets, store, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice' });
  await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob' });
  const stays = {
    noticeKey: 'order-stays:1',
    userId: ALICE,
    symbol: 'BTC-PERP',
    side: 'buy',
    amount: '0.5',
    price: '49950',
    orders: 1,
    raisedAt: '2027-01-01T00:00:00.000Z',
  } as const;
  await bus.publish('venueOrderStays', stays);
  await bus.publish('venueOrderStays', stays);
  await bus.publish('venueOrderStays', { ...stays, noticeKey: 'order-stays:2', side: 'sell', orders: 3 });
  expect(push.sent.map((m) => [m.address, m.title, m.body])).toEqual([
    [
      'https://push.example.invalid/alice',
      'Your BTC order is still open',
      'Your own rule blocks new positions, but we couldn’t cancel this order: buy 0.5 BTC at 49950. It can still fill until you cancel it.',
    ],
    [
      'https://push.example.invalid/alice',
      'Your BTC order is still open',
      'Your own rule blocks new positions, but we couldn’t cancel 3 of your orders. One of them: sell 0.5 BTC at 49950. They can still fill until you cancel them.',
    ],
  ]);
  expect(push.sent[0]?.quiet?.body).not.toContain('0.5');
  expect(new Set(push.sent.map((m) => m.tag)).size).toBe(2);
  expect((await store.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toEqual([]);
});

// Catches: somebody who left and never hears that their stop is gone, somebody else who does, and an amount on the locked screen of whoever hides them.
it('tells whoever walked away what isn’t true any more, once for each time they left', async () => {
  const { push, targets, store, bus } = await setup();
  await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice' });
  await verifyTarget(targets, { userId: BOB, channel: 'push', address: 'https://push.example.invalid/bob' });
  const gone = {
    noticeKey: 'away:1',
    userId: ALICE,
    what: 'stop_gone',
    symbol: 'BTC-PERP',
    coin: 'BTC',
    side: 'long',
    coins: ['BTC'],
    coveredShare: null,
    more: null,
    leftAt: '2027-01-01T00:00:00.000Z',
    raisedAt: '2027-01-01T01:00:00.000Z',
  } as const;
  const at = (noticeKey: string, minute: number) => ({ noticeKey, leftAt: `2027-01-01T00:0${minute}:00.000Z` });
  await bus.publish('venueWalkAwayBroken', { ...gone, coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:2', 1), what: 'opened', side: 'short', coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:3', 2), what: 'opened', coveredShare: '50%', coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:4', 3), coveredShare: '40%', coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:5', 4), what: 'larger', more: '200.00', coins: ['BTC'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:6', 5), what: 'several', coins: ['BTC', 'ETH'] });
  await bus.publish('venueWalkAwayBroken', { ...gone, ...at('away:7', 6), what: 'stuck', coins: ['BTC'] });
  expect(push.sent.map((m) => [m.title, m.body])).toEqual([
    ['BTC has no stop loss anymore', 'Your BTC long had a stop loss when you walked away. No stop loss covers it now.'],
    ['BTC opened without a stop loss', 'This changed after you walked away: a BTC short is open, and no stop loss covers it.'],
    ['BTC stop loss is partial', 'Your BTC long has grown since you walked away. Its stop loss covers 50% of it.'],
    ['BTC stop loss is partial', 'Your BTC long was fully covered when you walked away. Its stop loss covers 40% of it now.'],
    ['Your worst case is larger', 'Your stops can lose $200.00 more than when you walked away. Most of it is BTC.'],
    ['Several trades aren’t fully covered', 'This changed after you walked away: no stop loss covers all of BTC, ETH.'],
    ['BTC is still open after its stop loss', 'The stop loss fired and couldn’t close your whole BTC long. The rest is still open.'],
  ]);
  expect(new Set(push.sent.map((m) => m.address))).toEqual(new Set(['https://push.example.invalid/alice']));
  expect(new Set(push.sent.map((m) => m.tag)).size).toBe(7);
  expect(push.sent[0]?.href).toBe('/trade/futures?symbol=BTC-PERP&stop=1');
  expect(push.sent[4]?.quiet?.body).not.toContain('200');
  expect((await store.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toEqual([]);
});

describe('a forced close that got nearer', () => {
  // Catches: the second warning that takes the place of the first on the phone without a sound.
  it('has a name of its own on the phone, and says that it is nearer', async () => {
    const { push, targets, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/one' });
    const near = { danger: 'forced_close', basis: 'liquidation', cost: '120', distancePct: '8' } as const;
    await bus.publish('venueUrgentNotice', makeUrgent(near));
    await bus.publish('venueUrgentNotice', makeUrgent({ ...near, distancePct: '1.6', worse: 3, alertKey: 'urgent:nearer' }));
    expect(push.sent.map((m) => [m.tag, m.title])).toEqual([
      ['forced', 'BTC is near liquidation'],
      ['forced:3', 'BTC is now even nearer to liquidation'],
    ]);
  });
});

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
    expect(push.sent[0]?.title).toBe('BTC has no stop loss');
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
    expect(push.sent[0]?.body).toBe('BTC is 4.2% from liquidation. Getting there would cost you $4,189.41.');
    expect(push.sent[1]?.title).toBe('BTC has no stop loss');
    expect(push.sent[1]?.body).toBe('A 10% rise would close your BTC trade, costing $500.');
    expect(push.sent[2]?.title).toBe('BTC stop loss is partial');
    expect(push.sent[2]?.body).toBe('BTC stop loss only covers 40%. Its worst day this year would cost you $320 on the rest.');
    expect(push.sent[3]?.title).toBe('BTC stop loss doesn’t clear liquidation');
    expect(push.sent[3]?.body).toBe('BTC stop loss doesn’t clear liquidation. Its worst day this year would cost you $687.');
    // A stop loss on a short buys back the position.
    expect(push.sent[1]?.title.toLowerCase()).not.toContain('auto-sell');
    expect(push.sent[3]?.title.toLowerCase()).not.toContain('auto-sell');
    expect(push.sent[3]?.body.toLowerCase()).not.toContain('auto-sell');
  });

  it('says "up to" for a figure that is the most the trade can take, in every sentence that names one', async () => {
    const { push, targets, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice-device-token' });

    type Case = readonly [Partial<PayloadOf<'venueUrgentNotice'>>, certain: string, most?: string];
    const cases: readonly Case[] = [
      [
        { danger: 'forced_close', basis: 'liquidation', distancePct: '4.2' },
        // A sure figure is what the way to that price costs. The most is what the liquidation itself can take.
        'SOL is 4.2% from liquidation. Getting there would cost you $9,878.88.',
        'SOL is 4.2% from liquidation. That would cost you up to $9,878.88.',
      ],
      [{ danger: 'no_stop' }, 'SOL’s worst day this year would close your trade, costing $9,878.88.'],
      [{ danger: 'no_stop', basis: 'ten_pct' }, 'A 10% fall would close your SOL trade, costing $9,878.88.'],
      [{ danger: 'no_stop', basis: 'ten_pct', side: 'short' }, 'A 10% rise would close your SOL trade, costing $9,878.88.'],
      [
        { danger: 'part_stop', coveredShare: '40%' },
        'SOL stop loss only covers 40%. Its worst day this year would cost you $9,878.88 on the rest.',
      ],
      [
        { danger: 'part_stop', coveredShare: '40%', side: 'short' },
        'SOL stop loss only covers 40%. Its worst day this year would cost you $9,878.88 on the rest.',
      ],
      [
        { danger: 'part_stop', coveredShare: '40%', basis: 'ten_pct' },
        'SOL stop loss only covers 40%. A 10% fall would cost you $9,878.88 on the rest.',
      ],
      [
        { danger: 'part_stop', coveredShare: '40%', basis: 'ten_pct', side: 'short' },
        'SOL stop loss only covers 40%. A 10% rise would cost you $9,878.88 on the rest.',
      ],
      [{ danger: 'late_stop' }, 'SOL stop loss doesn’t clear liquidation. Its worst day this year would cost you $9,878.88.'],
      [
        { danger: 'late_stop', side: 'short' },
        'SOL stop loss doesn’t clear liquidation. Its worst day this year would cost you $9,878.88.',
      ],
      [{ danger: 'late_stop', basis: 'ten_pct' }, 'SOL stop loss doesn’t clear liquidation. A 10% fall would cost you $9,878.88.'],
      [
        { danger: 'late_stop', basis: 'ten_pct', side: 'short' },
        'SOL stop loss doesn’t clear liquidation. A 10% rise would cost you $9,878.88.',
      ],
    ];

    for (const [i, [over, certain, most = certain.replace('$', 'up to $')]] of cases.entries()) {
      const notice = { symbol: 'SOL-PERP', coin: 'SOL', cost: '9,878.88', ...over };
      await bus.publish('venueUrgentNotice', makeUrgent({ ...notice, alertKey: `urgent:exact:${i}`, costIsMost: false }));
      await bus.publish('venueUrgentNotice', makeUrgent({ ...notice, alertKey: `urgent:most:${i}`, costIsMost: true }));
      expect(push.sent.slice(-2).map((m) => m.body)).toEqual([certain, most]);
    }
  });

  // Catches: "SOL is 0.1% from liquidation" for a trade that is at its liquidation price.
  it('says that a trade is at its liquidation price, and what that can take where that is known', async () => {
    const { push, targets, bus } = await setup();
    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: 'https://push.example.invalid/alice-device-token' });
    const at = { danger: 'forced_close', distancePct: '0' } as const;
    await bus.publish('venueUrgentNotice', makeUrgent({ ...at, alertKey: 'a', basis: 'liquidation', cost: '300', costIsMost: true }));
    await bus.publish('venueUrgentNotice', makeUrgent({ ...at, alertKey: 'b', basis: 'unread', cost: null }));
    expect(push.sent.map((m) => m.body)).toEqual([
      'BTC is at its liquidation price. That would cost you up to $300.',
      'BTC is at its liquidation price.',
    ]);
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

  it('tells a phone of a fill, a liquidation and an alert that rang, and never of a deposit', async () => {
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
          { maxAttempts: 3, outOfAppEnabled: true, liveSignIns: async () => new Set([HERE]), takenBackAt: async () => null },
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
      sourceIdempotencyKey: 'fill-to-phone',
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
      sourceIdempotencyKey: 'liq-to-phone',
    });
    const priceAlert = await notify.create({
      userId: ALICE,
      kind: 'alert.price.crossed',
      titleKey: 'notify.alert.price.crossed.title',
      bodyKey: 'notify.alert.price.crossed.body',
      severity: 'action',
      sourceSubject: 'intafaced.notify.alert.price.crossed',
      sourceIdempotencyKey: 'price-alert-to-phone',
      askedChannels: ['push'],
      onlyAsked: true,
    });

    expect(push.sent.map((one) => one.kind)).toEqual(['trade.fill', 'trade.position.liquidated', 'alert.price.crossed']);
    expect(email.sent).toHaveLength(3);
    const pushRow = async (res: CreateResult) =>
      (await deliveries.listForNotification(res.notification!.id)).find((d) => d.channel === 'push');
    for (const res of [fill, liq, priceAlert]) expect(await pushRow(res)).toMatchObject({ status: 'accepted' });
    expect(await pushRow(deposit)).toMatchObject({ status: 'refused', refusalCode: 'channel.disabled' });
    push.sent.length = 0;

    // Verification code (`notify.channel.verify`) and urgent trade warnings (`trade.urgent.*`) still send over push.
    const reg = await notifyWithVerify.registerTarget({ userId: ALICE, channel: 'push', address: sub, locale: 'en', signIn: HERE });
    expect(reg.status).toBe('sent');
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]?.kind).toBe('notify.channel.verify');

    await verifyTarget(targets, { userId: ALICE, channel: 'push', address: sub });
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:alice-allowed:0' }));
    expect(push.sent).toHaveLength(2);
    expect(push.sent[1]?.kind).toBe('trade.urgent.no_stop');
  });

  it('marks a configured push gateway available after /health probe, stays unprobed when unhealthy, and refuses in PushChannel what a phone is not told of', async () => {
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

    // PushChannel itself refuses what a phone is not told of before ever hitting the gateway.
    const pushAdapter = channels.get('push');
    const sub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/probe-test',
      keys: { p256dh: 'A'.repeat(24), auth: 'B'.repeat(16) },
    });
    await expect(
      pushAdapter.deliver({
        notificationId: 'n-received',
        userId: ALICE,
        channel: 'push',
        kind: 'wallet.received',
        severity: 'info',
        titleKey: 'notify.wallet.received.title',
        bodyKey: 'notify.wallet.received.body',
        title: 'Money received',
        body: '0.1 BTC',
        href: '/trade/futures',
        locale: 'en',
        address: sub,
        idempotencyKey: 'n-received:push',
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
      title: 'BTC has no stop loss',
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
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => new Set([HERE]),
      takenBackAt: async () => null,
    });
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
    const reg = await notify.registerTarget({ userId: ALICE, channel: 'push', address: sub, locale: 'en', signIn: HERE });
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

    // 5. A fill reaches it with a second text without amounts, and as one that can wait while they look at the app.
    await notify.create({
      userId: ALICE,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'beta-walk-fill',
      params: { side: 'buy', qty: '0.1', marketId: 'BTC-PERP', price: '64000' },
    });
    expect(delivered).toHaveLength(3);
    expect(delivered[1]?.body).toMatchObject({ calm: false });
    expect(delivered[2]?.body).toMatchObject({
      body: 'buy 0.1 on BTC-PERP at 64000.',
      quiet: { title: 'Order filled', body: 'buy •••• on BTC-PERP at 64000.' },
      calm: true,
    });

    // 6. A warning about their protected money brings the moment that it names, for the device to write in its own time.
    await bus.publish('protocolProtectedAccountWarned', {
      userId: ALICE,
      chainId: 84_532,
      account: '0x00000000000000000000000000000000000A11cE',
      warning: 'payment_asked',
      own: true,
      from: '2027-01-16T08:00:00.000Z',
      warningKey: 'beta-walk-protected',
    });
    expect(delivered[3]?.body).toMatchObject({
      body: expect.stringContaining('from 16 January 2027 at 08:00 UTC'),
      moment: { text: '16 January 2027 at 08:00 UTC', at: Date.parse('2027-01-16T08:00:00Z') },
      data: { href: '/uc/account?kept=protect' },
    });

    // 7. Sign-out removes the push target so subsequent urgent warnings send nothing.
    expect(await notify.removeTarget(ALICE, 'push')).toBe(true);
    await bus.publish('venueUrgentNotice', makeUrgent({ userId: ALICE, alertKey: 'urgent:beta-walk:2' }));
    expect(delivered).toHaveLength(4);
  });
});

describe('what a phone is told', () => {
  // Catches: somebody who turns fills off and with them the warning about a trade in danger, an order that waits unheard, and a size on a locked screen.
  it('leaves out what the person turned off, but never a trade in danger', async () => {
    const off = new Set(['orders:push']);
    const store: CategoryPrefStore = {
      get: async (_user, category, channel) => !off.has(`${category}:${channel}`),
      list: async () => [],
      set: async () => ({ changed: false }),
    };
    const plan = planOutOfApp(new CategoryPrefs(store, new MemoryCommandLog(), () => []));
    const asked = (kind: string) => plan({ userId: ALICE, kind, channel: 'push', severity: 'action' });
    expect(await asked('trade.fill')).toBe('muted');
    for (const kind of ['trade.urgent.no_stop', 'trade.exit_failed.stop_loss', 'trade.wait.ready', 'alert.price.crossed'])
      expect(await asked(kind)).toBe('send');
    off.add('price_alerts:push').add('price_alerts:in_app');
    expect(await asked('trade.wait.ready')).toBe('muted');
    expect(await asked('trade.urgent.no_stop')).toBe('send');
    const prefs = new CategoryPrefs(store, new MemoryCommandLog(), () => []);
    expect(await prefs.allows(ALICE, 'trade.wait.ready', 'in_app')).toBe(true);
    expect(await prefs.allows(ALICE, 'alert.price.crossed', 'in_app')).toBe(false);
  });

  it('takes the size out of their own words too, and keeps the price', () => {
    const row = (titleKey: string, bodyKey: string, params: Notification['params']): Notification => ({
      id: 'n-1',
      userId: ALICE,
      kind: 'trade.wait.ready',
      titleKey,
      bodyKey,
      params,
      href: null,
      severity: 'action',
      readAt: null,
      sourceSubject: 'test',
      sourceIdempotencyKey: 'test',
      createdAt: new Date(0),
    });
    const waited = row('notify.wait.ready.title', 'notify.wait.closed.smaller.body', {
      market: 'ETH',
      planMarket: 'ETH',
      frame: 'the hour',
      markPrice: '2890',
      direction: 'below',
      targetPrice: '2900',
      sentence: 'sell 2.5 ETH if it closes below 2,900',
      left: '1.5',
      was: '2.5',
    });
    const quiet = renderQuiet(waited, 'en');
    expect(quiet?.body).toContain('ETH closed the hour at 2,890, below 2,900. You asked: “sell •••• ETH if it closes below ••••”.');
    expect(quiet?.body).not.toMatch(/2\.5|1\.5/);
    const rang = { marketId: 'ETH', direction: 'below', targetPrice: '2900', markPrice: '2890' };
    expect(renderQuiet(row('notify.alert.price.crossed.title', 'notify.alert.price.crossed.body', rang), 'en')).toBeNull();
  });
});

describe('one order is one notice', () => {
  const PERSON = '44444444-4444-4444-8444-4444444444b4';
  const OWNER = `0x${'a1'.repeat(20)}`;
  const OTHER = `0x${'b2'.repeat(20)}`;
  type Filled = Payload<'venueOrderFilled'>;
  type Fill = NonNullable<Filled['fills']>[number];

  const fill = (n: number, stillOpen: string): Fill => ({
    fillId: `f-${n}`,
    filledAt: new Date(Date.UTC(2026, 11, 25, 0, 0, n)).toISOString(),
    price: '3.02',
    amount: '1',
    result: '0.1',
    fee: '0.01',
    stillOpen,
  });
  const filled = (order: string, fills: Fill[], owner = OWNER): Filled => ({
    fillKey: `venue-fill:practice:${owner}:-:${fills[0]!.fillId}~${fills.at(-1)!.fillId}`,
    orderKey: `venue-order:practice:${owner}:-:${order}`,
    userId: PERSON,
    venueId: 'practice',
    owner,
    subAccount: null,
    symbol: 'ANT-PERP',
    market: 'perpetual',
    side: 'buy',
    price: '3.02',
    amount: String(fills.length),
    test: true,
    filledAt: fills.at(-1)!.filledAt,
    result: '0.1',
    fee: '0.01',
    asset: 'USDC',
    stillOpen: fills.at(-1)!.stillOpen!,
    fills,
  });

  async function inbox() {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const list = async () => (await notify.list({ userId: PERSON, limit: 20, unreadOnly: false })).items;
    /** By the name of the order: two notices of the same millisecond stand in no order. */
    const byOrder = async () => new Map((await list()).map((one) => [String(one.params.order).split(':').at(-1)!, one]));
    return { notify, bus, list, byOrder };
  }

  // Catches: "2.65458 is still open" beside "2.66196 is still open" for one purchase, a fill that counts twice because it was told again after a stop, and
  // an order that went on filling after it was read and says nothing new.
  it('keeps the newest message of an order, with every fill once, and counts it once', async () => {
    const { notify, bus, list, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', filled('one', [fill(1, '9'), fill(2, '8')]));
    await bus.publish('venueOrderFilled', filled('other', [fill(9, '0')]));
    await notify.markAllRead(PERSON);
    await bus.publish('venueOrderFilled', filled('one', [fill(1, '9'), fill(2, '8'), fill(3, '7')]));
    expect(await list()).toHaveLength(2);
    const [one, other] = [(await byOrder()).get('one'), (await byOrder()).get('other')];
    expect(one!.params.fills).toMatchObject([
      { id: 'f-1', qty: '1', stillOpen: '9' },
      { id: 'f-2', qty: '1', stillOpen: '8' },
      { id: 'f-3', qty: '1', stillOpen: '7' },
    ]);
    expect([one!.readAt, other!.readAt]).toEqual([null, expect.any(Date)]);
    expect(await notify.unreadCount(PERSON)).toBe(1);
  });

  // Catches: a message that names the newest part of an order as if it were the order, and hundreds of copies of the same fills.
  it('says what the whole order did, and keeps its fills once', async () => {
    const { bus, list } = await inbox();
    await bus.publish('venueOrderFilled', filled('one', [fill(1, '9')]));
    await bus.publish('venueOrderFilled', filled('one', [{ ...fill(2, '6'), price: '3.05', amount: '3', result: '0.2', fee: '0.03' }]));
    const [one] = await list();
    // (1 × 3.02 + 3 × 3.05) / 4 = 3.0425
    expect(one!.params).toMatchObject({ qty: '4', price: '3.043', result: '0.3', fee: '0.04', stillOpen: '6' });
    expect(one!.params.fills).toHaveLength(2);
  });

  // Catches: "at 60001.741212355716805443" on a phone, and the exact price lost where only the words should be shorter.
  it('says an average price as the app shows it in that market, and keeps the exact one', async () => {
    const { bus, byOrder } = await inbox();
    const exact = '60001.741212355716805443';
    let n = 0;
    const said = async (price: string, priceStep: string | undefined, order: string) => {
      await bus.publish('venueOrderFilled', {
        ...filled(order, [fill(++n, '9'), fill(++n, '8')]),
        price,
        ...(priceStep ? { priceStep } : {}),
      });
      const row = (await byOrder()).get(order)!;
      expect(row.params['price']).toBe(price);
      return / at ([\d.,]+)\. /.exec(renderNotification(row, 'en', 'push').body)?.[1];
    };
    expect(await said(exact, '1', 'btc')).toBe('60,002');
    expect(await said('3000.05', '0.1', 'eth')).toBe('3,000.1');
    expect(await said('0.123', '0.00001', 'doge')).toBe('0.12300');
    // told by a service from before this
    expect(await said('3.02', undefined, 'old')).toBe('3.02');
  });

  // Catches: "The price was 49161." on the phone or in What happened, and a digit lost on the way.
  it('says the price an alert rang at with its thousands apart, digit for digit', () => {
    const said = (kind: string, bodyKey: string, markPrice: string, targetPrice = '49000') => {
      const row = partial<Notification>({
        kind,
        titleKey: 'notify.alert.price.crossed.title',
        bodyKey,
        params: { market: 'ETH', markPrice, targetPrice },
      });
      const { body } = renderNotification(row, 'en', 'push');
      expect(renderInboxCopy(row, 'en').body).toBe(body);
      return body;
    };
    const fact = (price: string) => said('alert.watch.crossed', 'notify.alert.watch.crossed.fact.body', price);
    expect(fact('1597.5')).toContain('The price is 1,597.5.');
    expect(fact('1600.34')).toContain('The price is 1,600.34.');
    expect(fact('0.00001234')).toContain('The price is 0.00001234.');
    expect(said('alert.watch.crossed', 'notify.alert.watch.crossed.closed.body', '49161')).toContain('The price was 49,161.');
    expect(said('alert.price.crossed', 'notify.alert.price.fired.body', '49161.5')).toMatch(/ 49,000\. The price was 49,161\.5\.$/);
  });

  it('says a margin call in figures a person can read, and never too little to add', () => {
    const row = partial<Notification>({
      kind: 'trade.risk.margin_call',
      titleKey: 'notify.trade.risk.margin_call.title',
      bodyKey: 'notify.trade.risk.margin_call.body',
      params: {
        symbol: 'BTC-PERP',
        asset: 'USDC',
        level: '80',
        margin: '150',
        ratio: '83.339333333333333333',
        asked: '1206.250000000000000001',
      },
    });
    expect(renderNotification(row, 'en', 'push').body).toBe(
      'Your BTC-PERP margin ratio reached 83.33%, at or above your level of 80%. Add 1,206.26 USDC of margin to bring it back to 80%.',
    );
    expect(renderQuiet(row, 'en')?.body).toContain('Add •••• USDC');
  });

  // Catches: a buzz every half minute for three hours, and an order over time that ends without a word.
  it('tells a phone of an order over time when it starts and when it ends, and keeps the total between them', async () => {
    const store = new MemoryNotifyStore();
    const pushed: { title: string; tag: string | undefined; body: string }[] = [];
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true },
      partial<NonNullable<ConstructorParameters<typeof NotifyService>[2]>>({
        dispatcher: partial<NotificationDispatcher>({
          dispatch: async (row, opts) => {
            if (opts?.outOfApp) pushed.push({ ...renderInboxCopy(row, 'en'), tag: tagOf(row).tag });
            return { notificationId: row.id, outcomes: [], retry: false };
          },
        }),
      }),
    );
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const { result: _r, fee: _f, stillOpen: _s, asset: _a, ...bought } = filled('spread:7', [fill(1, '0')]);
    const piece = (n: number, last = false): Filled => {
      const { result: _made, fee: _paid, stillOpen: _left, ...one } = fill(n, '0');
      return { ...bought, fillKey: `${bought.fillKey}#${n}`, amount: '1', fills: [one], spread: { total: '4', last } };
    };
    for (const n of [1, 2, 3]) await bus.publish('venueOrderFilled', piece(n));
    expect(pushed.map(({ title, body }) => [title, body])).toEqual([
      ['Your spread order started, ANT-PERP', 'buy 1 of 4 on ANT-PERP at 3.02.'],
    ]);
    expect((await notify.list({ userId: PERSON, limit: 20, unreadOnly: false })).items).toMatchObject([
      { params: { qty: '3', ofTotal: '4' } },
    ]);
    await bus.publish('venueOrderFilled', piece(4, true));
    // the same end, read again
    await bus.publish('venueOrderFilled', piece(4, true));
    expect(new Set(pushed.slice(1).map(({ title, body }) => `${title}: ${body}`))).toEqual(
      new Set(['Your spread order is done, ANT-PERP: buy 4 of 4 on ANT-PERP at 3.02.']),
    );
    // one name for one message: the end stands beside the start and rings, and told twice it is still one
    expect(new Set(pushed.map(({ tag }) => tag)).size).toBe(2);
  });

  // Catches: the notices of a copy that stay unread after it was cleared, and the ones of the person's own account that go with them.
  it('lets the notices of a copy go with it, and nothing else', async () => {
    const { notify, bus, list, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', filled('before', [fill(1, '0')]));
    await new Promise((next) => setImmediate(next));
    const copiedAt = new Date(Math.max(Date.now(), (await list())[0]!.createdAt.getTime() + 1));
    while (Date.now() < copiedAt.getTime()) await new Promise((next) => setImmediate(next));
    await bus.publish('venueOrderFilled', filled('of-the-copy', [fill(2, '3')]));
    await bus.publish('venueOrderFilled', filled('of-another-wallet', [fill(3, '3')], OTHER));
    await bus.publish('venueCopyClosed', {
      copyKey: `venue-copy:practice:${OWNER}:-:2`,
      userId: PERSON,
      venueId: 'practice',
      owner: OWNER,
      subAccount: null,
      copiedAt: copiedAt.toISOString(),
      leftAt: new Date().toISOString(),
    });
    expect([...(await byOrder()).keys()].sort()).toEqual(['before', 'of-another-wallet']);
    expect(await notify.unreadCount(PERSON)).toBe(2);
  });

  // Catches: "Result -3.102 USDC, fees 0.081128 USDC" read as the whole trade after its fees, when it is this close before them and its fees alone (#22821).
  it('says of which fills the PnL and the fees are, closed and still open, over one fill and over several', async () => {
    const { bus, byOrder } = await inbox();
    const part = (n: number, amount: string, result: string, fee: string, stillOpen: string): Fill => ({
      ...fill(n, stillOpen),
      price: '57949',
      amount,
      result,
      fee,
    });
    const stop = (order: string, fills: Fill[], all: Pick<Filled, 'amount' | 'result' | 'fee' | 'stillOpen'>): Filled => ({
      ...filled(order, fills),
      symbol: 'BTC-PERP',
      side: 'sell',
      price: '57949',
      priceStep: '1',
      exit: { as: 'stop_loss', trigger: '57949' },
      ...all,
    });
    const whole = { amount: '0.002', result: '-3.102', fee: '0.081128', stillOpen: '0' };
    const half = { amount: '0.001', result: '-1.551', fee: '0.040564', stillOpen: '0.001' };
    const [first, second] = [part(2, '0.001', '-1.551', '0.040564', '0.001'), part(3, '0.001', '-1.551', '0.040564', '0')];
    await bus.publish('venueOrderFilled', stop('all', [part(1, '0.002', '-3.102', '0.081128', '0')], whole));
    await bus.publish('venueOrderFilled', stop('in-two', [first], half));
    const said = async (order: string) => {
      const row = (await byOrder()).get(order)!;
      const { body } = renderNotification(row, 'en', 'push');
      // No Spanish or French of it yet: the same words, never the old ones.
      for (const locale of ['es', 'fr'])
        expect(renderNotification(row, locale, 'push').body.split('This close: ')[1]).toBe(body.split('This close: ')[1]);
      return [body, renderQuiet(row, 'en')?.body];
    };
    const closed = [
      'sell 0.002 on BTC-PERP at 57,949. This close: PnL before fees -3.102 USDC, fees 0.081128 USDC. The position is closed.',
      'sell •••• on BTC-PERP at 57,949. This close: PnL before fees •••• USDC, fees •••• USDC. The position is closed.',
    ];
    expect(await said('all')).toEqual(closed);
    expect(await said('in-two')).toEqual([
      'sell 0.001 on BTC-PERP at 57,949. This close: PnL before fees -1.551 USDC, fees 0.040564 USDC. 0.001 is still open.',
      'sell •••• on BTC-PERP at 57,949. This close: PnL before fees •••• USDC, fees •••• USDC. •••• is still open.',
    ]);
    // the order goes on: the notice then speaks of both its fills
    await bus.publish('venueOrderFilled', stop('in-two', [second], { ...half, stillOpen: '0' }));
    expect(await said('in-two')).toEqual(closed);
  });

  // Catches: a short stop-loss fill described as a sale.
  it('names stop-loss fills consistently on longs and shorts', async () => {
    const { bus, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', {
      ...filled('long-sl', [fill(1, '0')]),
      side: 'sell',
      exit: { as: 'stop_loss', trigger: '2.9' },
      test: false,
    });
    await bus.publish('venueOrderFilled', {
      ...filled('short-sl', [fill(2, '0')]),
      side: 'buy',
      exit: { as: 'stop_loss', trigger: '3.2' },
      test: false,
    });
    const map = await byOrder();
    expect(map.get('long-sl')!.titleKey).toBe('notify.trade.venue_exit.stop_loss.title_long');
    expect(map.get('short-sl')!.titleKey).toBe('notify.trade.venue_exit.stop_loss.title_short');
  });
});

// Catches: a stop our engine could not set or close with shown only on the desk, so a person who left it never learns (#16490).
describe('failed stop or target notice (#16490)', () => {
  const PERSON = '44444444-4444-4444-8444-4444444444b4';

  it.each(['stop_loss', 'take_profit'] as const)('one inbox row per failed %s, however often it is published', async (kind) => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const failed = {
      exitKey: 'entry-exit:0d8d6c1e-1111-4111-8111-111111111111',
      userId: PERSON,
      symbol: 'ETH-PERP',
      kind,
      triggerPrice: '2850',
      unprotected: '0.5',
    };
    await bus.publish('venueExitFailed', failed);
    await bus.publish('venueExitFailed', failed);
    const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: `trade.exit_failed.${kind}`,
      titleKey: `notify.trade.exit_failed.${kind}.title`,
      params: { symbol: 'ETH-PERP', price: '2850', amount: '0.5' },
      href: '/trade/futures',
      severity: 'action',
    });
    const body = en[`notify.trade.exit_failed.${kind}.body`];
    for (const p of ['{symbol}', '{price}', '{amount}']) expect(body).toContain(p);
  });

  it('opens the coin it is about, and not the futures desk', async () => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const exitKey = 'coin-stop:0d8d6c1e-1111-4111-8111-111111111111:open';
    const left = { exitKey, userId: PERSON, symbol: 'BTC-USDC', kind: 'stop_loss' as const, triggerPrice: '95', unprotected: '600' };
    await bus.publish('venueExitFailed', { ...left, stillTrying: 'to_close' });
    await bus.publish('venueExitFailed', { ...left, exitKey: exitKey.replace('open', 'ended') });
    const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
    expect(items.map(({ href, params }) => [href, params?.amount])).toEqual([
      ['/trade/spot/BTC-USDC', '600'],
      ['/trade/spot/BTC-USDC', '600'],
    ]);
    // Catches: "set a new one" said while our own stop still sells. Somebody who does that sells twice.
    const words = items.map(({ bodyKey }) => String(en[bodyKey as keyof typeof en]));
    expect(words.filter((body) => body.includes('We keep trying. Don’t place a second order.'))).toHaveLength(1);
    expect(words.filter((body) => body.includes('close the position or set a new stop loss'))).toHaveLength(1);
  });
});

const PERSON = '44444444-4444-4444-8444-4444444444c7';

// Catches: a person who still counts on their automatic top-up because nobody told them it ended, who is told again at every restart, or by email or push.
it.each([
  { unanswered: false, body: 'notify.trade.auto_top_up.ended.body' },
  { unanswered: true, body: 'notify.trade.auto_top_up.ended.body_unanswered' },
] as const)('says once that an automatic top-up has ended (unanswered: $unanswered)', async ({ unanswered, body }) => {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const create = vi.spyOn(notify, 'create');
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const ended = {
    endKey: 'auto-top-up-ended:0d8d6c1e-1111-4111-8111-111111111111:1',
    userId: PERSON,
    symbol: 'ETH-PERP',
    unanswered,
    endedAt: '2026-12-26T08:00:00.000Z',
  };
  await bus.publish('venueAutoTopUpEnded', ended);
  await bus.publish('venueAutoTopUpEnded', { ...ended, endedAt: '2026-12-26T08:01:00.000Z' });
  expect(create.mock.calls.map(([input]) => input.outOfApp)).toEqual([false, false]);
  const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'trade.auto_top_up.ended',
    titleKey: 'notify.trade.auto_top_up.ended.title',
    bodyKey: body,
    params: { coin: 'ETH' },
  });
  expect(en[body]).toContain('No more margin is added to your {coin} position automatically.');
});

// Catches: a strategy that stops opening and closing after three months, and nobody told its person that one signature lets it go on.
it.each(strategyPermissionEnds.schema.shape.when.options)('tells them once that the permission of a strategy ends (%s)', async (when) => {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const create = vi.spyOn(notify, 'create');
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const runId = '0d8d6c1e-1111-4111-8111-111111111111';
  const ends = { userId: PERSON, runId, name: 'TEST trend', symbol: 'BTC-PERP', endsAt: '2027-03-30T12:00:00.000Z' };
  for (let twice = 0; twice < 2; twice += 1)
    await bus.publish('strategyPermissionEnds', { ...ends, when, noticeKey: `strategy-permission:${runId}:0:${when}` });
  expect(create.mock.calls.map(([input]) => input.outOfApp)).toEqual([true, true]);
  const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
  expect(items).toMatchObject([
    { titleKey: `notify.trade.strategy_run.permission.title_${when}`, params: { name: 'TEST trend' }, href: `/lab?run=${runId}` },
  ]);
  for (const key of [items[0]!.titleKey, items[0]!.bodyKey]) expect(Object.keys(en)).toContain(key);
});

// Catches: a message about a copied trader that leads to the page of ideas, which knows no copies.
it('leads to the copy when what ended, or waits for a signature, follows a trader', async () => {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const runId = '0d8d6c1e-1111-4111-8111-111111111111';
  const copy = { userId: PERSON, runId, name: 'Follows 0xabab…abab', symbol: '*' };
  await bus.publish('strategyPermissionEnds', { ...copy, when: 'over', endsAt: '2027-03-30T12:00:00.000Z', noticeKey: 'TEST-permission' });
  await bus.publish('strategyRunEnded', { ...copy, reason: 'trader_over', endedAt: '2027-03-30T12:00:00.000Z', endKey: 'TEST-ended' });
  const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
  expect(items.map((one) => one.href)).toEqual([`/follow?copy=${runId}`, `/follow?copy=${runId}`]);
});

// Catches: a strategy that stopped in the night, and a person who only finds out by looking, is told twice, or reads a key instead of a sentence.
it.each(strategyRunEnded.schema.shape.reason.options)(
  'says once, also out of the app, that a strategy stopped by itself (%s)',
  async (reason) => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const create = vi.spyOn(notify, 'create');
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const runId = '0d8d6c1e-1111-4111-8111-111111111111';
    const ended = { endKey: `strategy-run-ended:${runId}`, userId: PERSON, runId, name: 'TEST trend', symbol: 'BTC-PERP', reason };
    await bus.publish('strategyRunEnded', { ...ended, endedAt: '2026-12-30T03:00:00.000Z' });
    await bus.publish('strategyRunEnded', { ...ended, endedAt: '2026-12-30T03:00:01.000Z' });
    expect(create.mock.calls.map(([input]) => input.outOfApp)).toEqual([true, true]);
    const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      titleKey: 'notify.trade.strategy_run.ended.title',
      params: { name: 'TEST trend' },
      href: `/lab?run=${runId}`,
    });
    expect(Object.keys(en)).toContain(items[0]?.bodyKey);
    expect(en['notify.trade.strategy_run.ended.title']).toContain('{name}');
  },
);

// Catches: "What it held is being closed" about one that held nothing, and "run" or "strategy" to somebody who tested an idea or copies a trader.
it.each(strategyRunEnded.schema.shape.reason.options)(
  'says that something is being closed only while something is (%s)',
  async (reason) => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const runId = '0d8d6c1e-1111-4111-8111-111111111111',
      at = '2026-12-30T03:00:00.000Z',
      ended = { userId: PERSON, runId, name: 'TEST trend', symbol: 'BTC-PERP', reason, endedAt: at };
    for (const state of ['closing', 'closed', 'unknown', null] as const) {
      const endKey = `strategy-run-ended:${state}`;
      await bus.publish('strategyRunEnded', { ...ended, endKey, ...(state ? { exposure: { at, state } } : {}) });
      const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false }),
        { bodyKey } = items.find((one) => one.sourceIdempotencyKey === endKey)!,
        said = JSON.stringify(Object.entries(en).find(([key]) => key === bodyKey)?.[1]);
      expect(/(is|are) being closed/.test(said), said).toBe(state === 'closing');
      expect(/Check whether it still has/.test(said), said).toBe(state === 'unknown' || state === null);
      expect(said).not.toMatch(/\b(run|runs|strategy|strategies)\b(?! it)/i);
    }
  },
);

describe('deposit credited notices (W-deposit-09, J-wallet-02 #7)', () => {
  const ALICE = '11111111-1111-4111-8111-111111111111';
  const BOB = '22222222-2222-4222-8222-222222222222';

  const credited = {
    depositId: '33333333-3333-4333-8333-333333333333',
    userId: ALICE,
    assetId: 'USDT',
    networkId: 'ethereum',
    amount: '100',
    txHash: `0x${'ab'.repeat(32)}`,
    ledgerTxId: '44444444-4444-4444-8444-444444444444',
    creditedAt: '2026-10-24T12:00:00.000Z',
  };

  async function wired(notify: NotifyService) {
    const bus = new MemoryEventBus('svc-pay');
    await subscribeNotificationEvents(bus, notify);
    return bus;
  }

  it('tells the customer the deposit is in their balance, once however often svc-pay announces it', async () => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = await wired(notify);

    await bus.publish('payDepositCreditPosted', credited);
    await bus.publish('payDepositCreditPosted', credited);

    const inbox = await notify.list({ userId: ALICE, limit: 10, unreadOnly: false });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({
      kind: 'bank.deposit.credited',
      titleKey: 'notify.bank.deposit.credited.title',
      bodyKey: 'notify.bank.deposit.credited.body',
      params: {
        amount: '100',
        asset: 'USDT',
        networkId: 'ethereum',
        depositId: credited.depositId,
        txHash: credited.txHash,
        ledgerTxId: credited.ledgerTxId,
      },
      href: null,
      sourceSubject: payDepositCreditPosted.subject,
      sourceIdempotencyKey: credited.depositId,
    });
    expect((await notify.list({ userId: BOB, limit: 10, unreadOnly: false })).items).toHaveLength(0);
  });

  it('keeps the inbox row and asks for a retry when an out-of-app channel wants one', async () => {
    class ChannelDown extends NotifyService {
      override async create(input: Parameters<NotifyService['create']>[0]): Promise<CreateResult> {
        const result = await super.create(input);
        return {
          ...result,
          dispatch: {
            notificationId: 'n-deposit',
            retry: true,
            outcomes: [{ channel: 'email', status: 'failed', code: null, detail: 'gateway 503', retryable: true }],
          },
        };
      }
    }
    const notify = new ChannelDown(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = await wired(notify);

    await expect(bus.publish('payDepositCreditPosted', credited)).rejects.toThrow(/retry/);
    expect((await notify.list({ userId: ALICE, limit: 10, unreadOnly: false })).items).toMatchObject([{ kind: 'bank.deposit.credited' }]);
  });
});
