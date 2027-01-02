import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Looks, Prices } from '../domain/looks.js';

// Another build can be named, to see that these fail there.
const { VenueClient, metered, onBehalfOf } = (await import(process.env.CLIENT_UNDER_TEST ?? './client.js')) as typeof import('./client.js');

/**
 * The time of this file. The client, the venue here and the tests share one clock, and it stands still while a question or an answer is on
 * the wire. When everybody only waits, it goes on to the moment that the next of them waits for. So nothing takes less time than it says,
 * and nobody waits for it.
 */
let onTheWire = 0;
let over = false;
let clock: Promise<void>;
const nextTurn = setImmediate;
beforeAll(() => {
  const send = globalThis.fetch;
  vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) => {
    onTheWire += 1;
    try {
      const res = await send(...asked);
      const answer = await res.arrayBuffer();
      return new Response(answer, { status: res.status, headers: res.headers });
    } finally {
      onTheWire -= 1;
    }
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  const goOn = async (): Promise<void> => {
    while (!over) {
      await new Promise<void>((r) => nextTurn(r));
      if (onTheWire === 0 && vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
    }
  };
  clock = goOn();
});
afterAll(async () => {
  over = true;
  await clock;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The time limit of a test holds on this clock too: what would wait too long for a person is too long here.
let began = 0;
beforeEach(() => void (began = performance.now()));
afterEach(({ task }) => expect(performance.now() - began, 'milliseconds on the clock of this file').toBeLessThan(task.timeout));

let server: Server | undefined;
afterEach(() => new Promise((r) => server!.close(r)));

/** Answers every question with a history of so many orders, a moment later, and counts what that costs by the venue's own rules. */
async function venue(rows: number): Promise<{ url: string; cost: () => number; asked: () => number }> {
  let asked = 0;
  const row = {
    order: { coin: 'ETH', side: 'B', limitPx: '1', sz: '0.0', oid: 1, timestamp: 1, origSz: '1', cloid: null },
    status: 'filled',
    statusTimestamp: 1,
  };
  const answer = JSON.stringify(Array.from({ length: rows }, () => row));
  server = createServer((_req, res) => {
    asked += 1;
    // While the venue takes its time, nothing is on the wire.
    onTheWire -= 1;
    setTimeout(() => {
      onTheWire += 1;
      res.setHeader('content-type', 'application/json').end(answer);
    }, 200);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`,
    cost: () => asked * (20 + Math.floor(rows / 20)),
    asked: () => asked,
  };
}
const together = (client: InstanceType<typeof VenueClient>, members: number) =>
  Promise.allSettled(
    Array.from({ length: members }, (_, n) => onBehalfOf({ lane: 'person', account: `0x${n}` }, () => client.history(`0x${n}`))),
  );

it('sixty long histories in the same moment do not pass the share, though each costs six times as much as a short one', async () => {
  const at = await venue(2_000);
  const client = new VenueClient(at.url, { weightPerMinute: 1_100, lagMs: 300_000 });
  await together(client, 60);
  expect(at.asked()).toBeGreaterThan(3);
  expect(at.cost()).toBeLessThanOrEqual(1_100);
}, 20_000);

it('short ones give back what was booked for them: as many go through as the parts of the share allow', async () => {
  const at = await venue(10);
  const client = new VenueClient(at.url, { weightPerMinute: 1_100, lagMs: 300_000 });
  await together(client, 60);
  // 308 points are for members who read. The rest is kept for orders, for the service's own work and for new wallets.
  expect(at.asked()).toBe(15);
  expect(at.cost()).toBeLessThanOrEqual(1_100);
}, 20_000);

it('when it says that there is room for the work of this service, there is, for every share', async () => {
  const at = await venue(0);
  for (const weightPerMinute of [350, 400, 500, 700, 1_100]) {
    const client = new VenueClient(at.url, { weightPerMinute, lagMs: 300_000 });
    for (let n = 0; n < 60; n += 1) {
      const said = client.hasRoomFor(20);
      const went = await onBehalfOf({ lane: 'background', account: null }, () => client.history('0x1')).then(
        () => true,
        () => false,
      );
      expect(went, `${weightPerMinute} points, request ${n}`).toBe(said);
      if (!went) break;
    }
  }
}, 60_000);

it('a list dearer than the last time: the look is broken off, nothing is concluded, and it begins again with the new price', async () => {
  // 2,000 rows: 120 points.
  const at = await venue(2_000);
  const client = new VenueClient(at.url, { weightPerMinute: 1_000_000, lagMs: 300_000 });
  const prices = new Prices();
  prices.noteTrades('0x1', 0, 20);
  prices.note('0x1', 'history', 20);
  const wanted: number[] = [];
  let [now, done] = [0, 0];
  const asked: string[] = [];
  const held = { at: 10, of: () => 0n };
  const list = (name: string) => async () => {
    asked.push(name);
    await client.history('0x1');
    return { from: 0, to: 9, all: [], found: [], holes: [], whole: true };
  };
  const looks = new Looks({
    room: {
      hasRoomForLook: (points) => (wanted.push(points), true),
      hasAnyRoomForLook: () => true,
      canEverLook: () => true,
      keepForLook: () => undefined,
    },
    prices,
    now: () => now,
    due: async () => (done > 0 ? [] : [{ account: '0x1', orders: [{ id: 'a', cloid: '0xa', coin: 'BTC', deadline: 1, from: 0 }] }]),
    time: async () => 5,
    asks: () => ({
      status: async () => null,
      positions: async () => held,
      trades: list('trades'),
      tradesSince: list('newer'),
      view: async () => (asked.push('view'), { ...held, open: new Map() }),
      history: async () => (await list('history')(), []),
      openOrders: async () => [],
      arrived: async () => undefined,
      explained: async () => null,
    }),
    inTurn: (_account, run) => run(),
    done: async () => void (done += 1),
    neverFits: async () => undefined,
    pauseMs: 1_000,
    warn: () => undefined,
  });
  for (let n = 0; n < 4; n += 1, now += 1_000) await looks.step();
  // The trades were dearer, then the history was, and each time all of it began again.
  expect(asked).toEqual(['trades', 'trades', 'view', 'history', 'trades', 'view', 'history']);
  // The room is looked at for the new price: 20 and 6 more for the other questions.
  expect(wanted).toEqual([46, 146, 46, 146, 146]);
  expect(done).toBe(1);
}, 20_000);

it('what is kept for a look: long readings give way at once, new orders only when its turn has come, and short questions never wait', async () => {
  const at = await venue(0);
  const client = new VenueClient(at.url, { weightPerMinute: 500, lagMs: 300_000 });
  const ask = (lane: 'order' | 'person' | 'background', run: () => Promise<unknown> = () => client.history('0x2')) =>
    onBehalfOf({ lane, account: lane === 'background' ? null : '0x2' }, run).then(
      () => 'went',
      (e: Error) => (e.message.includes('did not answer') || e.message.includes('cannot read') ? 'went' : e.message),
    );
  const NO = expect.stringMatching(/Too much is going on at once/);
  // 332 are for orders and our own work, and 71 of them are always for our own.
  client.keepForLook(() => 250, false);
  expect(await ask('person')).toEqual(NO);
  expect(await ask('person', () => client.positions('0x2'))).toBe('went');
  expect(await ask('order')).toBe('went');
  // The part that is always for our own work stays that.
  expect(await ask('background')).toBe('went');
  // Its turn has come: a new order waits as long as that takes, and only after eight seconds it is refused.
  client.keepForLook(() => 230, true);
  const waited = ask('order');
  setTimeout(() => client.keepForLook(() => 0, false), 700);
  expect(await waited).toBe('went');
  client.keepForLook(() => 230, true);
  expect(await ask('order')).toEqual(NO);
  const meter = { points: 0 };
  await onBehalfOf({ lane: 'order', account: null, look: true }, () => metered(meter, () => client.history('0x1')));
  expect(meter.points).toBe(20);
  client.keepForLook(() => 0, false);
  expect(await ask('order')).toBe('went');
}, 20_000);

it('after a look, the readings that waited for it leave new orders the part that is always theirs', async () => {
  const at = await venue(0);
  const client = new VenueClient(at.url, { weightPerMinute: 600, lagMs: 300_000 });
  const ask = (lane: 'order' | 'person' | 'background', n: number, look = false) =>
    onBehalfOf({ lane, account: lane === 'background' || look ? null : `0x${n}`, look }, () => client.history(`0x${n}`)).then(
      () => 1,
      () => 0,
    );
  // Of 424, a look takes 160, and then everybody reads as much as they get.
  for (let n = 0; n < 8; n += 1) expect(await ask('order', 0, true)).toBe(1);
  let [readings, orders] = [0, 0];
  for (let n = 0; n < 12; n += 1) readings += (await ask('background', n)) + (await ask('person', n));
  for (let n = 100; n < 120; n += 1) orders += await ask('order', n);
  // 171 are always for new orders: eight questions of 20 points.
  expect(orders).toBeGreaterThanOrEqual(8);
  expect(readings).toBeGreaterThanOrEqual(4);
}, 60_000);

/** Answers each type with what is given here, at once, and writes down what was asked. */
async function answering(answers: Record<string, unknown>): Promise<{ url: string; asked: string[] }> {
  const at = await venue(0);
  const asked: string[] = [];
  server!.removeAllListeners('request');
  server!.on('request', (req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      const { type } = JSON.parse(body) as { type: string };
      asked.push(type);
      const answer = answers[type];
      if (answer === undefined) res.writeHead(500).end();
      else res.setHeader('content-type', 'application/json').end(JSON.stringify(answer));
    });
  });
  return { url: at.url, asked };
}
const waits = (oid: number) => ({
  coin: 'BTC',
  side: 'B',
  limitPx: '50000',
  sz: '0.01',
  origSz: '0.02',
  oid,
  timestamp: 5,
  cloid: `0xA${oid}`,
});
const book = (many: number) => Array.from({ length: many }, (_, n) => waits(n));
const viewOf = (openOrders: unknown[]) => ({
  clearinghouseState: { marginSummary: { accountValue: '1' }, assetPositions: [], time: 9 },
  openOrders,
});
const clientAt = (url: string, weightPerMinute = 1_100) => new VenueClient(url, { weightPerMinute, lagMs: 300_000 });

it('the overall view gives whole orders, and one that cannot be read is named all the same', async () => {
  const row = { ...waits(7), cloid: '0xAB' };
  const { url, asked } = await answering({ webData2: viewOf([row, { cloid: '0xCD', coin: 'BTC' }, { ...row, cloid: null }]) });
  const { open } = await clientAt(url).wholeView('0x1');
  expect(asked).toEqual(['webData2']);
  expect([...open.keys()]).toEqual(['0xab', '0xcd']);
  expect(open.get('0xab')).toMatchObject({ oid: '7', cloid: '0xab', status: 'open', side: 'buy', since: 5 });
  expect(open.get('0xcd')).toBeNull();
});

// Catches: an order that waits called "not there", because the exchange ended its list of 2,100 orders before it came.
it.each([100, 2_000])('a list of %i orders may have ended early: the plain list names the others', async (many) => {
  const { url, asked } = await answering({ webData2: viewOf(book(many)), frontendOpenOrders: book(many), openOrders: book(2_100) });
  const { open } = await clientAt(url).wholeView('0x1');
  expect(open.get('0xa2099')).toMatchObject({ oid: '2099', status: 'open', side: 'buy', since: 5 });
  expect((await clientAt(url).openOrders('0x1')).some((o) => o.cloid === '0xa2099')).toBe(true);
  expect(asked).toEqual(['webData2', 'openOrders', 'frontendOpenOrders', 'openOrders']);
});
it.each([
  ['does not come', undefined],
  ['names fewer than the one that it has to complete', book(99)],
])('the plain list %s: then there is no answer, and not a part of one', async (_what, openOrders) => {
  const { url } = await answering({ webData2: viewOf(book(100)), frontendOpenOrders: book(100), openOrders });
  await expect(clientAt(url).wholeView('0x1')).rejects.toMatchObject({ code: 'venue.unavailable' });
  await expect(clientAt(url).openOrders('0x1')).rejects.toMatchObject({ code: 'venue.unavailable' });
});

// Catches: a look that begins again for ever, because its price never holds the question that completes a list which ended early.
it('there was no room for the plain list: the next look waits for the room that both questions need', async () => {
  const { url } = await answering({ webData2: viewOf(book(100)), openOrders: book(101) });
  const asLook = <T>(run: () => Promise<T>) => onBehalfOf({ lane: 'order', account: null, look: true }, run);
  const client = clientAt(url, 500);
  const prices = new Prices();
  prices.noteTrades('0x1', 0, 20);
  const wanted: number[] = [];
  let now = 0;
  const held = { at: 10, of: () => 0n };
  const none = async () => ({ from: 0, to: 9, all: [], found: [], holes: [], whole: true });
  const looks = new Looks({
    room: {
      hasRoomForLook: (points) => (wanted.push(points), true),
      hasAnyRoomForLook: () => true,
      canEverLook: () => true,
      keepForLook: () => undefined,
    },
    prices,
    now: () => now,
    due: async () => [{ account: '0x1', orders: [{ id: 'a', cloid: '0xa', coin: 'BTC', deadline: 1, from: 0 }] }],
    time: async () => 5,
    asks: () => ({
      status: async () => null,
      positions: async () => held,
      trades: none,
      tradesSince: none,
      view: () => client.wholeView('0x1'),
      history: async () => [],
      openOrders: async () => [],
      arrived: async () => undefined,
      explained: async () => null,
    }),
    inTurn: (_account, run) => asLook(run),
    done: async () => undefined,
    neverFits: async () => undefined,
    pauseMs: 1_000,
    warn: () => undefined,
  });
  // Everything but the room for one question is used up.
  while (client.hasAnyRoomForLook(40)) await asLook(() => client.positions('0x1')).catch(() => undefined);
  await looks.step();
  now += 1_000;
  await looks.step();
  expect(wanted).toEqual([46, 46]);
}, 20_000);
