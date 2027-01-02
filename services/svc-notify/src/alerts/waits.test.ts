import { waitDraftSchema, type WaitDraft } from '@intafaced/contracts/alert-wait';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDeliveryStore, MemoryTargetStore } from '../channel-store.js';
import type { OutboundMessage } from '../channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from '../channels/gateway.js';
import { ChannelRegistry } from '../channels/registry.js';
import { renderInboxCopy } from '../channels/render.js';
import { NotificationDispatcher } from '../dispatch.js';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import type { VenueMarkSource } from './venue-http-mark.js';
import type { Exchange, HeldPosition, VenueCandleRead } from './waits.js';

const START = Date.parse('2026-12-13T10:20:00.000Z');
const HOUR = 3_600;
const at = (seconds: number) => new Date(START + seconds * 1_000);
/** Seconds from the start until the first hour closes, at 11:00. */
const CLOSE = 40 * 60;
const USER = 'u1';
const OWNER = '0x1111111111111111111111111111111111111111';
const HALF: WaitDraft = {
  sentence: 'if btc closes the hour below 44k, close half',
  frame: '1h',
  plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
  owner: OWNER,
  held: '0.25',
};
const REACHED: WaitDraft = { ...HALF, sentence: 'if btc hits 44k, close half', frame: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

function rig(store = new MemoryAlertStore(), inbox = new MemoryNotifyStore(), notify = new NotifyService(inbox, { fanoutEnabled: true })) {
  const world = {
    price: '45000' as string | null,
    /** The hour candles by when they open, in seconds from the start; null when nobody can read them. */
    hours: new Map<number, string>() as Map<number, string> | null,
    minutes: [] as VenueCandleRead[],
    held: { side: 'long', size: '0.25' } as HeldPosition | null | 'unknown',
    now: at(0),
    exchange: { id: 'before', practice: false } as Exchange | null,
    /** Whose prices come out. */
    prices: 'before',
  };
  const venue: VenueMarkSource = {
    kind: 'live',
    listing: async () => 'listed',
    exchange: async () => world.exchange,
    quote: async () =>
      world.price === null
        ? { kind: 'unavailable', reason: 'refused' }
        : { kind: 'ok', price: world.price, at: world.now, venueId: world.prices },
    candles: async (_symbol, interval, { since, before }) => {
      if (world.hours === null) return { kind: 'unavailable', detail: 'down' };
      const all =
        interval === '1m' ? world.minutes : [...world.hours].map(([open, close]) => ({ openAt: at(open), high: '99999', low: '1', close }));
      return {
        kind: 'ok',
        venueId: world.prices,
        asOf: world.now,
        candles: all.filter((one) => one.openAt >= since && one.openAt < before),
      };
    },
  };
  const alerts = new AlertService(
    store,
    { kind: 'live', quote: async () => ({ kind: 'unavailable', reason: 'refused' }) },
    notify,
    undefined,
    { ...TEST_ALERT_LIMITS, triggerLogDays: 30 },
  );
  alerts.attachVenueMarks(venue);
  alerts.attachPositions(async () => world.held);
  const make = (wait: WaitDraft, expiresAt?: Date) =>
    alerts.create(
      {
        userId: USER,
        marketId: 'BTC-PERP',
        marketKind: 'venue',
        direction: 'below',
        condition: 'less_than',
        targetPrice: '44000',
        wait,
        expiresAt,
      },
      at(0),
    );
  const look = async (seconds: number) => {
    world.now = at(seconds);
    vi.setSystemTime(world.now);
    return (await alerts.evaluateDueAlerts(world.now)).fired;
  };
  const watch = async (from: number, to: number) => {
    let fired = 0;
    for (let s = from; s <= to; s += 30) fired += await look(s);
    return fired;
  };
  const messages = async () =>
    (await inbox.list({ userId: USER, limit: 20, unreadOnly: false })).items.map((one) => ({
      ...renderInboxCopy(one, 'en'),
      href: one.href,
    }));
  return { alerts, world, make, look, watch, messages, store, inbox };
}

describe('an order that waits for a candle to close', () => {
  // Catches: the live price setting it off before the hour is over, a close exactly at the price, or a second question.
  it('asks once, on the finished candle and never on the live price', async () => {
    const { alerts, world, make, look, watch, messages } = rig();
    const { id } = await make(HALF);
    world.price = '43000';
    world.hours!.set(CLOSE - HOUR, '43000');
    expect(await watch(3, CLOSE + 3)).toBe(0);
    world.hours!.set(CLOSE - HOUR, '44000');
    expect(await watch(CLOSE + 6, CLOSE + HOUR)).toBe(0);
    world.hours!.set(CLOSE, '43999.5');
    expect(await look(CLOSE + HOUR + 6)).toBe(1);
    expect(await watch(CLOSE + HOUR + 9, CLOSE + 2 * HOUR + 30)).toBe(0);

    const [message, ...more] = await messages();
    expect(more).toEqual([]);
    expect(message!.body).toBe(
      'BTC closed the hour at 43,999.5, below 44,000. You asked: “if btc closes the hour below 44k, close half”. Nothing is sent until you confirm.',
    );
    expect(message!.href).toBe(`/trade/futures?symbol=BTC-PERP&wait=${id}`);
    expect((await alerts.get(USER, id))?.wait?.fired).toEqual({ price: '43999.5', at: at(CLOSE + HOUR).toISOString(), late: null });
    await expect(alerts.setActive(USER, id, true, at(CLOSE + 3 * HOUR))).rejects.toMatchObject({ code: 'alert.not_editable' });
  });

  // Catches: a new version or an outage that loses the close, or that reports it as if somebody had been watching.
  it('finds the close it missed while it was down, and says that it comes late', async () => {
    const before = rig();
    await before.make(HALF);
    await before.watch(3, 60);
    const { world, look, messages } = rig(before.store, before.inbox);
    world.hours = new Map([
      [CLOSE - HOUR, '43500'],
      [CLOSE, '46000'],
    ]);
    expect(await look(CLOSE + 2 * HOUR)).toBe(1);
    expect((await messages())[0]!.body).toContain('Nobody was watching from 2026-12-13 11:00:00 UTC to 2026-12-13 13:00:00 UTC');
  });

  // Catches: a candle nobody could read counted as "it did not happen", and an order that waits for ever.
  it('says that it could not tell when the candles stay unreadable past the end', async () => {
    const { alerts, world, make, look, messages } = rig();
    const { id } = await make(HALF, at(CLOSE + 60));
    world.hours = null;
    await look(CLOSE + 30);
    await look(CLOSE + 90);
    expect((await alerts.get(USER, id))?.status).toBe('active');
    expect(await messages()).toEqual([]);
    await look(CLOSE + 60 + 16 * 60);
    expect(await alerts.get(USER, id)).toMatchObject({ status: 'expired', wait: { unread: { to: at(CLOSE + 60).toISOString() } } });
    expect((await messages())[0]!.body).toContain('could not be read');
  });

  // Catches: a wait past three days, one that stays on after its end, and an end that swallows the last candle.
  it('waits for three days at most and still judges the candle that closed just before its end', async () => {
    const { alerts, world, make, look } = rig();
    await expect(make(HALF, at(3 * 86_400 + 1))).rejects.toMatchObject({ code: 'alert.expiry_too_far' });
    const longest = await make(HALF);
    expect(longest.expiresAt).toEqual(at(3 * 86_400));
    await alerts.remove(USER, longest.id);

    const quiet = await make(HALF, at(CLOSE + 2));
    world.hours!.set(CLOSE - HOUR, '45000');
    expect(await look(CLOSE + 8)).toBe(0);
    expect((await alerts.get(USER, quiet.id))?.status).toBe('expired');
    vi.setSystemTime(at(0));
    const last = await make(HALF, at(CLOSE + 2));
    world.hours!.set(CLOSE - HOUR, '43000');
    expect(await look(CLOSE + 8)).toBe(1);
    expect((await alerts.get(USER, last.id))?.status).toBe('fired');
  });
});

describe('a phone while nobody can say who is signed in', () => {
  // Catches: a message that is due once, closed for good in the seconds in which our own service gave no answer, so the phone never rings.
  it.each(['a waiting order', 'a price alert'])('%s still rings once the answer is back, and then once', async (what) => {
    const sent: OutboundMessage[] = [];
    const targets = new MemoryTargetStore(),
      deliveries = new MemoryDeliveryStore(),
      inbox = new MemoryNotifyStore();
    const push = {
      channel: 'push' as const,
      unavailableReason: null,
      deliver: async (message: OutboundMessage) => {
        sent.push(message);
        return { reference: null };
      },
    };
    const channels = new ChannelRegistry([
      new InAppChannel(),
      new UnconfiguredChannel('email', []),
      push,
      new UnconfiguredChannel('sms', []),
    ]);
    let silent = true;
    const liveSignIns = async () => (silent ? ('unknown' as const) : new Set(['here']));
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns,
      takenBackAt: async () => null,
    });
    const notify = new NotifyService(inbox, { fanoutEnabled: true }, { targets, deliveries, channels, dispatcher });
    const verifyExpiresAt = at(HOUR);
    await targets.upsert({
      userId: USER,
      channel: 'push',
      address: 'phone',
      locale: 'en',
      verifyTokenHash: 'x',
      verifyExpiresAt,
      signIn: 'here',
    });
    await targets.markVerified(USER, 'push', 'x', at(0));

    const { alerts, world, make, look } = rig(new MemoryAlertStore(), inbox, notify);
    if (what === 'a waiting order') await make(REACHED);
    else await alerts.create({ userId: USER, marketId: 'BTC-PERP', marketKind: 'venue', direction: 'below', targetPrice: '44000' }, at(0));
    world.price = '43999';
    // More looks than a delivery has tries.
    for (let n = 1; n <= 5; n++) await look(30 * n);
    expect(sent).toEqual([]);
    silent = false;
    world.price = '45000';
    for (let n = 6; n <= 8; n++) await look(30 * n);
    expect(sent.map((one) => one.address)).toEqual(['phone']);
    expect((await inbox.list({ userId: USER, limit: 20, unreadOnly: false })).items).toHaveLength(1);
  });
});

describe('an order that waits for a price', () => {
  // Catches: a touch during an outage that is never told because the price came back.
  it('reads back the minutes nobody watched', async () => {
    const { world, make, look, messages } = rig();
    await make(REACHED);
    await look(30);
    world.minutes = [{ openAt: at(600), high: '45000', low: '43990', close: '44900' }];
    expect(await look(1_200)).toBe(1);
    const [message] = await messages();
    expect(message!.body).toContain('BTC reached 43,990.');
    expect(message!.body).toContain('Nobody was watching');
  });
});

describe('the position when it happens', () => {
  // Catches: an order prepared for more than is left, or for a position that is gone or turned around.
  it.each([
    [{ side: 'long', size: '0.1' }, 'down to 0.1 from 0.25'],
    [null, 'nothing to prepare'],
    [{ side: 'short', size: '0.25' }, 'nothing to prepare'],
  ] as const)('%j is named in the message', async (held, words) => {
    const { world, make, look, messages } = rig();
    await make(REACHED);
    world.held = held;
    world.price = '43999';
    expect(await look(30)).toBe(1);
    expect((await messages())[0]!.body).toContain(words);
  });

  // Catches: a stop between the message and the row that writes a second, different question.
  it('is asked about once when the service stops between the message and the row', async () => {
    const { alerts, world, make, look, messages, store } = rig();
    const { id } = await make(REACHED);
    const settle = store.settleWait.bind(store);
    store.settleWait = async () => {
      throw new Error('stopped');
    };
    world.price = '43999';
    await expect(look(30)).rejects.toThrow('stopped');
    store.settleWait = settle;
    world.price = '43000';
    world.held = null;
    expect(await look(33)).toBe(1);
    expect((await messages()).map((one) => one.body)).toEqual([expect.stringContaining('BTC reached 43,999.')]);
    expect((await alerts.get(USER, id))?.wait?.fired?.price).toBe('43999');
    expect(await alerts.answerWait('someone-else', id, { answer: 'opened', by: 'first' })).toBeNull();
  });

  // Catches: one waiting order sent from two tabs or two devices, sent after the person said no, or lost for good because the exchange
  // refused it.
  it('is one try’s to send, asks again only when that try sent nothing, and a no is final', async () => {
    const { alerts, world, make, look } = rig();
    const { id } = await make(REACHED);
    world.price = '43999';
    await look(30);
    const answer = async () => (await alerts.get(USER, id))?.wait?.answer ?? null;
    const takes = (by: string | null = null) => alerts.answerWait(USER, id, { answer: 'opened', by });
    const says = () => alerts.answerWait(USER, id, { answer: 'passed', by: null });
    await takes('first');
    await takes('first');
    await expect(takes('second')).rejects.toThrow('alert.wait_answered');
    await expect(takes()).rejects.toThrow('alert.wait_answered');
    expect((await says())?.wait?.answer).toBe('opened');
    await alerts.giveBackWait(USER, id, 'second');
    await alerts.giveBackWait('someone-else', id, 'first');
    expect(await answer()).toBe('opened');
    await alerts.giveBackWait(USER, id, 'first');
    expect(await answer()).toBeNull();
    await takes('second');
    // The first try's message arrives a second time, late.
    await alerts.giveBackWait(USER, id, 'first');
    expect(await answer()).toBe('opened');
    await alerts.giveBackWait(USER, id, 'second');
    await says();
    await expect(takes('third')).rejects.toThrow('alert.wait_answered');
    expect(await answer()).toBe('passed');
  });
});

describe('an order that waited when we changed exchange', () => {
  const PRACTICE: Exchange = { id: 'practice', practice: true };

  // Catches: an order written on one exchange that is set off by another one's price or candle, that keeps asking there, or that somebody can
  // still send there. A wrong price here opens or closes a trade nobody asked for.
  it('ends, says so once, is never judged on the new prices and is nobody’s to send', async () => {
    const { alerts, world, make, look, messages, store } = rig();
    const [asks, sent] = [await make(REACHED), await make({ ...REACHED, sentence: 'sent before' })];
    world.price = '43999';
    expect(await look(3)).toBe(2);
    await alerts.answerWait(USER, sent.id, { answer: 'opened', by: 'sent' });
    world.price = '45000';
    const [waits, stopped] = [await make({ ...REACHED, sentence: 'still waits' }), await make({ ...HALF, sentence: 'stopped before' })];
    await alerts.setActive(USER, stopped.id, false, at(4));
    // Written before our service kept the exchange.
    const older = await store.create({
      userId: USER,
      marketId: 'BTC-PERP',
      marketKind: 'venue',
      direction: 'below',
      condition: 'less_than',
      targetPrice: '44000',
      expiresAt: at(HOUR),
      wait: { ...REACHED, sentence: 'an older one' },
    });

    // The prices change before anybody can say which exchange it is.
    Object.assign(world, { price: '40000', prices: 'practice', exchange: null });
    expect(await look(6)).toBe(0);
    await expect(alerts.answerWait(USER, asks.id, { answer: 'opened', by: 'a' })).rejects.toThrow('notify.venue_markets_unavailable');
    world.exchange = PRACTICE;
    await expect(alerts.answerWait(USER, asks.id, { answer: 'opened', by: 'a' })).rejects.toThrow('alert.wait_moved');
    expect(await look(9)).toBe(0);
    expect(await look(12)).toBe(0);

    for (const { id } of [asks, waits, stopped, older]) {
      expect(await alerts.get(USER, id)).toMatchObject({ status: 'expired', wait: { moved: at(9).toISOString() } });
      await expect(alerts.answerWait(USER, id, { answer: 'opened', by: 'a' })).rejects.toThrow('alert.wait_moved');
    }
    // It went out on the old exchange, so nobody is told that nothing was sent.
    await expect(alerts.answerWait(USER, sent.id, { answer: 'opened', by: 'an old review' })).rejects.toThrow('alert.wait_answered');
    await expect(alerts.answerWait(USER, sent.id, { answer: 'opened', by: 'sent' })).rejects.toThrow('alert.wait_moved');
    const said = (await messages()).filter((one) => one.title === 'An order that waited has ended').map((one) => one.body);
    expect(said).toHaveLength(4);
    expect(said).toContainEqual(expect.stringMatching(/^You asked: “still waits”\. .*Nothing was sent\./));

    // One written on the new exchange goes on as ever.
    world.price = '45000';
    await make({ ...REACHED, sentence: 'a new one' });
    world.price = '43999';
    expect(await look(15)).toBe(1);
  });
});

describe('a new trade that waits', () => {
  const BUY = { do: 'order', symbol: 'BTC-PERP', side: 'buy' } as const;
  const trade = (plan: object) => ({
    sentence: 'if btc hits 44k, long btc risk 200 stop 43120',
    frame: null,
    plan,
    owner: OWNER,
    held: null,
  });

  // Catches: a trade that comes back without the stop or the risk the person agreed to.
  it.each([
    { ...BUY, value: '500', stop: '43120', target: '46000' },
    { ...BUY, risk: '200', stop: '43120' },
  ])('still has its stop when it asks: %j', async (plan) => {
    const { alerts, world, make, look } = rig();
    const { id } = await make(waitDraftSchema.parse(trade(plan)));
    world.price = '43999';
    expect(await look(30)).toBe(1);
    expect((await alerts.get(USER, id))?.wait?.plan).toEqual(plan);
  });

  // Catches: a size that follows from a stop nobody named, or two sizes of which one is dropped.
  it.each([
    { ...BUY, risk: '200' },
    { ...BUY, risk: '200', stop: '0' },
    { ...BUY, value: '500', risk: '200', stop: '43120' },
    { ...BUY, stop: '43120' },
  ])('is refused when its size is not told one way: %j', (plan) => {
    expect(waitDraftSchema.safeParse(trade(plan)).success).toBe(false);
  });
});
