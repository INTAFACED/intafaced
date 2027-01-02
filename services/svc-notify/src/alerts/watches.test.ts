import type { Watch } from '@intafaced/contracts/alert-watch';
import { WATCH_FRAME_MS } from '@intafaced/contracts/alert-watch';
import type { WaitDraft } from '@intafaced/contracts/alert-wait';
import { columns, studyOf, type Candle } from '@intafaced/conditions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderInboxCopy } from '../channels/render.js';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import { createVenueHttpMarkSource, type VenueMarkSource } from './venue-http-mark.js';
import type { MarketSays } from './watches.js';

const HOUR = WATCH_FRAME_MS['1h'];
const TOP = Date.parse('2026-12-13T10:00:00.000Z');
const START = TOP + 20 * 60_000;
const USER = 'u1';
const RSI: Watch = {
  what: { is: 'study', id: 'rsi', set: [14], line: 0 },
  way: 'below',
  than: { is: 'level', value: '30' },
  frame: '1h',
  on: 'close',
};
const FUNDING: Watch = {
  what: { is: 'fact', fact: 'funding' },
  way: 'above',
  than: { is: 'level', value: '0.0001' },
  frame: null,
  on: 'touch',
};
const lineAt = (p: number): Watch => ({
  what: { is: 'price' },
  way: 'through',
  than: { is: 'line', from: { t: TOP - 10 * HOUR, p }, to: { t: TOP, p: p + 10 } },
  frame: '1h',
  on: 'touch',
});

const BUY: WaitDraft = {
  sentence: 'if eth rsi closes below 30 on 1h, buy $500',
  frame: null,
  plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy', value: '500' },
  owner: '0x' + 'a'.repeat(40),
  held: null,
};

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: START }));
afterEach(() => void vi.useRealTimers());

function rig() {
  /** 400 finished hours that go up and down around 3000, and the one that runs. */
  const hours: Candle[] = Array.from({ length: 401 }, (_, i) => {
    const c = 3000 + Math.sin(i / 2) * 20;
    return { t: TOP - (400 - i) * HOUR, o: c, h: c + 5, l: c - 5, c, v: 10 };
  });
  const world = {
    now: new Date(START),
    down: false,
    asOf: null as Date | null,
    reads: 0,
    exchange: 'v',
    says: { funding: 0.00005, interest: 5e8, move: 0.01, price: 3000 } as Omit<MarketSays, 'at'> | null,
  };
  const venue: VenueMarkSource = {
    kind: 'live',
    listing: async () => 'listed',
    exchange: async () => ({ id: world.exchange, practice: false }),
    quote: async () =>
      world.down ? { kind: 'unavailable', reason: 'refused' } : { kind: 'ok', price: '3000', at: world.now, venueId: 'v' },
    candles: async () => ({ kind: 'unavailable', detail: 'not asked here' }),
    watch: {
      page: async (_symbol, frame, { since, before }) => {
        world.reads += 1;
        if (world.down || frame !== '1h') return null;
        return {
          venueId: 'v',
          asOf: world.asOf ?? world.now,
          candles: hours.filter((one) => one.t >= since.getTime() && one.t < before.getTime()),
        };
      },
      says: async () => (world.down || !world.says ? null : { at: world.now, ...world.says }),
    },
  };
  const inbox = new MemoryNotifyStore(),
    store = new MemoryAlertStore();
  const alerts = new AlertService(
    store,
    { kind: 'live', quote: async () => ({ kind: 'unavailable', reason: 'refused' }) },
    new NotifyService(inbox, { fanoutEnabled: true }),
    undefined,
    { ...TEST_ALERT_LIMITS, triggerLogDays: 30, repeatFrequencies: ['every_crossing'], textMaxLength: 200 },
  );
  alerts.attachVenueMarks(venue);
  const make = (watch: Watch, more: { frequency?: 'once' | 'every_crossing'; message?: string } = {}) =>
    alerts.createWatch({ userId: USER, marketId: 'ETH-PERP', watch, ...more }, world.now);
  /** The candle of this hour as it is now; an hour that isn't there yet begins. */
  const price = (c: number, t = Math.floor(world.now.getTime() / HOUR) * HOUR) => {
    const at = hours.findIndex((one) => one.t === t);
    const candle = { t, o: c, h: c + 1, l: c - 1, c, v: 10 };
    if (at < 0) hours.push(candle);
    else hours[at] = candle;
  };
  const look = async (minutes: number) => {
    world.now = new Date(TOP + minutes * 60_000);
    vi.setSystemTime(world.now);
    return (await alerts.evaluateDueWatches(world.now)).fired;
  };
  const messages = async () =>
    (await inbox.list({ userId: USER, limit: 20, unreadOnly: false })).items.map((one) => renderInboxCopy(one, 'en'));
  const order = (watch: Watch, expiresAt?: Date) =>
    alerts.createWait({ userId: USER, marketId: 'ETH-PERP', watch, wait: BUY, ...(expiresAt ? { expiresAt } : {}) }, world.now);
  return { alerts, world, hours, make, order, price, look, messages, store };
}

describe('an alert on more than one price', () => {
  // Catches: the unfinished candle ringing, a number other than the chart's, a second message, or an alert that stays on after it rang.
  it('rings once when the hour closes with RSI below 30, and names the number the chart draws', async () => {
    const { make, price, look, messages, hours, store } = rig();
    const made = await make(RSI);
    expect(made).toMatchObject({ kind: 'watch', targetPrice: '3000', watch: RSI });
    price(2800);
    expect(await look(59)).toBe(0);
    expect(await look(60)).toBe(0); // the exchange may still be adding a trade
    price(2700);
    expect(await look(61)).toBe(1);
    expect(await look(62)).toBe(0);
    const closed = hours.filter((one) => one.t <= TOP);
    const drawn = studyOf('rsi')!.run(columns(closed), [14])[0]!.at(-1)!;
    expect(drawn).toBeLessThan(30);
    expect(await messages()).toEqual([
      expect.objectContaining({
        title: 'ETH: RSI 14 below 30',
        body: `The 1h candle closed with it at ${Number(drawn.toFixed(2))}. The price was 2,800.`,
      }),
    ]);
    expect((await store.get(USER, made.id))?.status).toBe('fired');
  });

  // Catches: a condition somebody wrote that is refused, rings again while it still holds, or says “at 1” to them.
  it('rings once when a condition somebody wrote comes true', async () => {
    const { make, price, look, messages } = rig();
    await make({
      what: { is: 'own', name: 'Flush', text: 'rsi(close, 14) < 30 and close < lowest(low, 20)[1]' },
      way: 'above',
      than: { is: 'level', value: '1' },
      frame: '1h',
      on: 'close',
    });
    price(2800);
    expect(await look(59)).toBe(0);
    expect(await look(61)).toBe(1);
    price(2700, TOP + HOUR);
    expect(await look(121)).toBe(0);
    expect(await messages()).toEqual([
      expect.objectContaining({ title: 'ETH: Flush is true', body: 'It became true on the 1h close. The price was 2,800.' }),
    ]);
    await expect(make({ ...RSI, what: { is: 'own', text: 'rsi(close)' } })).rejects.toThrow(/takes two values/);
  });

  // Catches: a ring while nobody could read the market, a close that is skipped after an outage, or a late one that sounds like now.
  it('rings about the close it missed, and says that it is late', async () => {
    const { make, price, look, messages, world } = rig();
    await make(RSI);
    price(2800);
    world.down = true;
    expect(await look(61)).toBe(0);
    world.down = false;
    world.asOf = new Date(TOP + 59 * 60_000);
    expect(await look(62)).toBe(0); // the answer is older than the close
    world.asOf = null;
    world.now = new Date(TOP + 90 * 60_000);
    price(2810);
    expect(await look(90)).toBe(1);
    expect((await messages())[0]!.body).toContain('at 2026-12-13 11:00 UTC. We couldn’t tell you then.');
  });

  // Catches: an alert that rings at once because its condition is already so, or a repeating one that rings twice for one candle.
  it('waits for the next time when it is already so, and rings once for each time', async () => {
    const { make, price, look } = rig();
    price(2800, TOP - HOUR);
    price(2790);
    const at2900: Watch = { ...RSI, what: { is: 'price' }, than: { is: 'level', value: '2900' } };
    await make(at2900, { frequency: 'every_crossing' });
    expect(await look(61)).toBe(0);
    for (const [hour, close, rang] of [
      [1, 2950, 0],
      [2, 2880, 1],
      [3, 2870, 0],
      [4, 2900, 0],
      [5, 2899, 1],
    ] as const) {
      price(close, TOP + hour * HOUR);
      expect([hour, await look(hour * 60 + 61), await look(hour * 60 + 62)]).toEqual([hour, rang, 0]);
    }
  });

  // Catches: funding that isn't known counting as zero, and a rise seen across a gap being lost.
  it('rings when funding rises above, and never on a value nobody knows', async () => {
    const { make, look, messages, world } = rig();
    await make(FUNDING, { message: 'Close the long.' });
    expect(await look(21)).toBe(0);
    world.says = { ...world.says!, funding: Number.NaN };
    expect(await look(22)).toBe(0);
    world.says = { ...world.says!, funding: 0.0002 };
    expect(await look(23)).toBe(1);
    expect(await look(24)).toBe(0);
    expect(await messages()).toEqual([
      expect.objectContaining({
        title: 'ETH: funding above 0.01% an hour',
        body: 'Close the long. It is at 0.02% now. The price is 3,000.',
      }),
    ]);
  });

  // Catches: a slanted line read at the wrong moment, or one market's candles asked for again by every alert on it.
  it('rings when the price touches the line where it is now, with one read for all alerts', async () => {
    const { make, look, price, messages, world } = rig();
    price(3000);
    for (let i = 0; i < 5; i++) await make(lineAt(3040)); // 3050 at the start of this hour
    expect(await look(21)).toBe(0);
    expect(world.reads).toBe(1);
    price(3049);
    expect(await look(22)).toBe(0);
    price(3051);
    expect(await look(23)).toBe(5);
    expect((await messages())[0]).toMatchObject({
      title: 'ETH: price through your line',
      body: 'The price is 3,051. Your line is at 3,050.',
    });
  });

  // Catches: an alert on the close judged on the candle that still runs, because one that looks at every moment read it, or a last trade that is missed.
  it('judges a close on finished candles only, also beside an alert that looks all the time', async () => {
    const { make, look, price, messages } = rig();
    await make(lineAt(9000));
    await make({ ...RSI, what: { is: 'price' }, than: { is: 'level', value: '2900' } });
    price(2950);
    for (const minutes of [21, 40, 59.95]) expect(await look(minutes)).toBe(0);
    price(2950, TOP); // the candle's last trade came after it was read
    price(2800, TOP + HOUR);
    for (const minutes of [60.05, 60.1, 61, 90, 119]) expect(await look(minutes)).toBe(0);
    expect(await look(121)).toBe(1);
    expect((await messages())[0]!.body).toBe('The 1h candle closed at 2,800. The level was at 2,900.');
  });

  // Catches: a message that names another level than the one typed, or a price on the wrong side of it (#21403).
  it('names the typed level and the price it closed at to the last digit', async () => {
    const { make, look, price, messages } = rig();
    price(2010);
    await make({ ...RSI, what: { is: 'price' }, than: { is: 'level', value: '1999.99' } });
    price(1999.98, TOP + HOUR);
    expect(await look(121)).toBe(1);
    expect((await messages())[0]).toMatchObject({
      title: 'ETH: price below 1,999.99',
      body: 'The 1h candle closed at 1,999.98. The level was at 1,999.99.',
    });
  });

  // Catches: an alert on a coin with few candles that stays silent for good, because the first ones can never have a number.
  it('steps over candles that can’t be worked out, and rings once there are enough', async () => {
    const { make, look, price, hours } = rig();
    hours.splice(0, 390);
    await make(RSI);
    for (let hour = 0; hour < 12; hour++) {
      price(3000 + hour * 5, TOP + hour * HOUR);
      expect(await look(hour * 60 + 61)).toBe(0);
    }
    price(1000, TOP + 12 * HOUR);
    expect(await look(12 * 60 + 61)).toBe(1);
  });

  // Catches: a study the chart doesn't have, or a condition kept with the old side it stood on after an edit.
  it('refuses what can’t be worked out, and starts anew when it is changed', async () => {
    const { alerts, make, look, world } = rig();
    await expect(make({ ...RSI, what: { is: 'study', id: 'rsi', set: [0], line: 0 } })).rejects.toThrow('not the numbers it takes');
    await expect(make({ ...RSI, what: { is: 'study', id: 'obv', set: [], line: 0 } })).rejects.toThrow('where the chart begins');
    const vwap: Watch = { ...RSI, what: { is: 'price' }, than: { is: 'study', id: 'vwap', set: [30], line: 0 }, frame: '15m' };
    await expect(make(vwap)).rejects.toThrow('further back');
    const made = await make(FUNDING);
    await look(21);
    await alerts.edit(USER, made.id, { watch: { ...FUNDING, than: { is: 'level', value: '0.00001' } } });
    expect(await look(22)).toBe(0); // already above the new number
    world.says = { ...world.says!, funding: 0 };
    expect(await look(23)).toBe(0);
    world.says = { ...world.says!, funding: 0.00002 };
    expect(await look(24)).toBe(1);
    await expect(alerts.edit(USER, made.id, { targetPrice: '3100' })).rejects.toThrow();
  });
});

// Catches: a number the exchange doesn't give being read as zero, or an answer without a time counting as fresh.
it('reads what the market says from the trade service, and nothing it doesn’t say', async () => {
  const answers: Record<string, unknown> = {
    '/api/v1/venue/market-states': {
      asOf: '2026-12-13T10:20:00.000Z',
      value: {
        markets: [
          { symbol: 'ETH-PERP', funding1h: '0.0000125', openInterest: '500000000' },
          { symbol: 'NEW-PERP', funding1h: null, openInterest: null },
        ],
      },
    },
    '/api/v1/venue/tickers': {
      asOf: '2026-12-13T10:19:58.000Z',
      venueId: 'v',
      value: { 'ETH-PERP': { mark: '3300', open: '3000' }, 'NEW-PERP': { mark: '2', changePct: '0.5' } },
    },
  };
  const says = (symbol: string, more: Record<string, unknown> = {}) =>
    createVenueHttpMarkSource({
      baseUrl: 'http://trade',
      fetchImpl: async (url) => Response.json({ ...answers, ...more }[new URL(String(url)).pathname] ?? null),
    }).watch?.says(symbol);
  expect(await says('ETH-PERP')).toEqual({
    at: new Date('2026-12-13T10:19:58.000Z'),
    price: 3300,
    funding: 0.0000125,
    interest: 5e8,
    move: 3300 / 3000 - 1,
  });
  expect(await says('NEW-PERP')).toMatchObject({ funding: Number.NaN, interest: Number.NaN, move: 0.5 });
  expect(await says('GONE-PERP')).toBeNull();
  expect(await says('ETH-PERP', { '/api/v1/venue/tickers': { value: { 'ETH-PERP': { mark: '1' } } } })).toBeNull();
});

describe('an order that waits for a condition', () => {
  // Catches: a condition that sends something or asks twice, asks as an alert instead of as an order, or can be taken by two pages.
  it('asks once when the hour closes with it, and one try gets the order', async () => {
    const { alerts, order, price, look, messages, store } = rig();
    const made = await order(RSI);
    expect(made).toMatchObject({ kind: 'watch', watch: RSI, wait: { sentence: BUY.sentence, venue: 'v' } });
    expect((await alerts.evaluateDueAlerts(new Date(START))).fired).toBe(0);
    price(2800);
    expect(await look(59)).toBe(0);
    expect(await look(60)).toBe(0);
    price(2700);
    expect(await look(61)).toBe(1);
    expect(await look(62)).toBe(0);
    expect(await messages()).toEqual([
      expect.objectContaining({
        title: 'It happened: review your ETH order',
        body: `ETH: RSI 14 below 30 on the 1h close. The price was 2,800. You asked: “${BUY.sentence}”. Nothing is sent until you confirm.`,
      }),
    ]);
    expect(await store.get(USER, made.id)).toMatchObject({
      status: 'fired',
      wait: { fired: { price: '2800', at: new Date(TOP + HOUR).toISOString(), late: null } },
    });
    await alerts.answerWait(USER, made.id, { answer: 'opened', by: 'one' });
    await expect(alerts.answerWait(USER, made.id, { answer: 'opened', by: 'two' })).rejects.toMatchObject({
      code: 'alert.wait_answered',
    });
  });

  // Catches: an order that waits for ever, one set off by a close after its end, or an unreadable end told as "it did not happen".
  it('ends at its time, still judges the last close before it, and says when nobody could tell', async () => {
    const past = rig();
    const quiet = await past.order(RSI, new Date(TOP + HOUR + 60_000));
    past.price(3010);
    await past.look(59);
    past.world.now = new Date(TOP + HOUR);
    past.price(2700);
    expect(await past.look(125)).toBe(0);
    expect((await past.store.get(USER, quiet.id))?.status).toBe('expired');
    expect(await past.messages()).toEqual([]);

    vi.setSystemTime(START);
    const last = rig();
    last.price(2800);
    const made = await last.order(RSI, new Date(TOP + HOUR + 2_000));
    expect(await last.look(61)).toBe(1);
    expect((await last.store.get(USER, made.id))?.status).toBe('fired');

    vi.setSystemTime(START);
    const dark = rig();
    const lost = await dark.order(FUNDING, new Date(TOP + 40 * 60_000));
    dark.world.down = true;
    await dark.look(30);
    await dark.look(41);
    expect(await dark.store.get(USER, lost.id)).toMatchObject({
      status: 'expired',
      wait: { unread: { to: new Date(TOP + 40 * 60_000).toISOString() } },
    });
    expect((await dark.messages())[0]!.body).toContain('could not be read');
  });

  // Catches: prices of another exchange than the one it was written on deciding about an order.
  it('is never judged on another exchange', async () => {
    const { world, order, price, look, store, alerts } = rig();
    const { id } = await order({ ...RSI, on: 'touch' });
    await look(30);
    world.exchange = 'w';
    price(2700);
    expect(await look(31)).toBe(0);
    await alerts.evaluateDueAlerts(world.now);
    expect((await store.get(USER, id))?.wait?.moved).toBeTruthy();
  });
});
