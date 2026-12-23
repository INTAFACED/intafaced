import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, OWN_CTXS, ctx, fakeFetch, listings, type Answers } from './fake-exchange.testkit.js';
import { MarketReader } from './index.js';

const START = 1_797_960_000_000;

const book = (coin: string, bids: [string, string][], asks: [string, string][], time = Date.now() - 1) => ({
  s: { coin, time, levels: [bids, asks].map((side) => side.map(([px, sz]) => ({ px, sz, n: 1 }))) },
});
type Rows = { p: string; s: string }[];
const change = (coin: string, removed: [number[], number[]], put: [Rows, Rows], time = Date.now()) => ({
  c: coin,
  t: time,
  r: removed,
  l: put,
});
const packed = (value: object) => ({ c: deflateRawSync(JSON.stringify(value)).toString('base64') });
const trade = (coin: string, tid: number, time: number, side = 'B') => ({
  coin,
  side,
  px: '100.0',
  sz: '0.5',
  time,
  tid,
  users: ['0xa', '0xb'],
});

async function following(coins: readonly string[], dexs: readonly string[] = [], answers?: Answers) {
  const said: string[] = [];
  const warned: string[] = [];
  const sockets: FakeSocket[] = [];
  const { fetch, calls } = fakeFetch(answers);
  const reader = new MarketReader({
    dexs,
    fetch,
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    warn: (message) => warned.push(message),
    events: {
      onBook: (b) =>
        said.push(`book ${b.coin} ${b.bids.map((l) => `${l.px}x${l.sz}`).join(' ')} | ${b.asks.map((l) => `${l.px}x${l.sz}`).join(' ')}`),
      onTrades: (coin, trades) => said.push(`trades ${coin} ${trades.map((t) => `${t.id}:${t.takerSide}`).join(' ')}`),
      onPrices: (p) => said.push(`prices ${p.coin} ${p.mark}`),
      onAway: (names) => said.push(`away ${names.join(' ')}`),
    },
  });
  reader.watch(coins);
  await vi.advanceTimersByTimeAsync(0);
  const last = () => sockets.at(-1)!;
  last().open();
  const heard = () => said.splice(0);
  return { reader, sockets, last, heard, warned, calls };
}

const real = (socket: FakeSocket) => {
  socket.say(
    'l2',
    book(
      'BTC',
      [
        ['99.0', '1.0'],
        ['98.0', '2.0'],
      ],
      [
        ['101.0', '1.0'],
        ['102.0', '2.0'],
      ],
    ),
  );
  socket.say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
};
const REAL = ['book BTC 99.0x1.0 98.0x2.0 | 101.0x1.0 102.0x2.0', 'prices BTC 100.0'];

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => vi.useRealTimers());

describe('the stream', () => {
  it('asks for the prices of each list, and for each coin its book, its own prices and its trades', async () => {
    const { last, reader } = await following(['BTC', 'xyz:TSLA'], ['xyz']);
    expect(last().url).toBe('wss://api.hyperliquid.xyz/ws');
    expect(last().subscribed()).toEqual([
      'subscribe assetCtxs:',
      'subscribe assetCtxs:xyz',
      'subscribe l2:BTC',
      'subscribe l2:xyz:TSLA',
      'subscribe activeAssetCtx:BTC',
      'subscribe activeAssetCtx:xyz:TSLA',
      'subscribe trades:BTC',
      'subscribe trades:xyz:TSLA',
    ]);
    reader.watch(['xyz:TSLA']);
    expect(last().subscribed().slice(8)).toEqual([
      'unsubscribe l2:BTC',
      'unsubscribe activeAssetCtx:BTC',
      'unsubscribe trades:BTC',
      'unsubscribe assetCtxs:',
    ]);
    expect(reader.status()).toMatchObject({ coins: 1, away: ['xyz:TSLA'], subscriptions: 4 });
  });

  it('follows a book through plain and packed changes', async () => {
    const { last, heard } = await following(['BTC']);
    real(last());
    expect(heard()).toEqual(REAL);
    // The exchange repeats the change that made the whole book: the book already holds it.
    last().say('l2', { u: change('BTC', [[1], [0]], [[], []], START - 1) });
    expect(heard()).toEqual([]);
    last().say('l2', { u: change('BTC', [[0], []], [[], [{ p: '100.5', s: '3.0' }]]) });
    last().say('l2', packed(change('BTC', [[], [1]], [[{ p: '98.5', s: '4.0' }], []])));
    expect(heard()).toEqual(['book BTC 98.0x2.0 | 100.5x3.0 101.0x1.0 102.0x2.0', 'book BTC 98.5x4.0 98.0x2.0 | 100.5x3.0 102.0x2.0']);
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    last().say('assetCtxs', { dex: '', ctxs: [ctx('100.5'), ...OWN_CTXS.slice(1)] });
    expect(heard()).toEqual(['prices BTC 100.5']);
  });

  it.each([
    ['a change that does not fit', () => ({ u: change('BTC', [[7], []], [[], []]) })],
    ['a crossed book', () => ({ u: change('BTC', [[], []], [[{ p: '101.5', s: '1.0' }], []]) })],
    ['a crossed whole book', () => book('BTC', [['102.0', '1.0']], [['101.0', '1.0']])],
    ['an empty side', () => ({ u: change('BTC', [[0, 1], []], [[], []]) })],
    ['a size that is a number', () => ({ s: { coin: 'BTC', time: Date.now(), levels: [[{ px: '99.0', sz: 1 }], []] } })],
  ])('%s takes the coin away until a whole new book has come', async (_what, message) => {
    const { last, heard, warned, reader } = await following(['BTC']);
    real(last());
    heard();
    const before = last().subscribed().length;
    last().say('l2', message());
    expect(heard()).toEqual(['away BTC']);
    expect(warned).toHaveLength(1);
    expect(last().subscribed().slice(before)).toEqual(['unsubscribe l2:BTC', 'subscribe l2:BTC']);
    last().say('l2', { u: change('BTC', [[0], []], [[], []]) });
    expect(heard()).toEqual([]);
    expect(reader.status().away).toEqual(['BTC']);
    real(last());
    expect(heard()).toEqual(REAL);
    expect(reader.status()).toMatchObject({ away: [], restarts: 0 });
  });

  it("a coin's own prices come each second and win over its list's, until they stop", async () => {
    const { last, heard } = await following(['BTC']);
    real(last());
    heard();
    last().say('activeAssetCtx', { coin: 'BTC', ctx: ctx('100.5') });
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    expect(heard()).toEqual(['prices BTC 100.5']);
    await vi.advanceTimersByTimeAsync(6_000);
    last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    expect(heard()).toEqual(['prices BTC 100.0']);
    last().say('activeAssetCtx', { coin: 'BTC', ctx: ctx('0') });
    expect(heard()).toEqual(['away BTC']);
  });

  it('a price that stays the same is told again every 15 seconds, so its market is never taken for a silent one', async () => {
    const { last, heard } = await following(['BTC']);
    real(last());
    heard();
    const again = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      last().say('l2', { u: change('BTC', [[], []], [[{ p: `97.${ms / 1_000}`, s: '1.0' }], []]) });
      last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
      return heard().filter((line) => !line.startsWith('book'));
    };
    expect(await again(9_000)).toEqual([]);
    expect(await again(6_000)).toEqual(['prices BTC 100.0']);
    expect(await again(8_000)).toEqual([]);
  });

  it('a price that is missing takes only that coin away', async () => {
    const { last, heard } = await following(['BTC', 'ETH']);
    real(last());
    last().say('l2', book('ETH', [['9.0', '1.0']], [['11.0', '1.0']]));
    heard();
    last().say('assetCtxs', { dex: '', ctxs: [ctx('100.0', { markPx: null }), ...OWN_CTXS.slice(1)] });
    expect(heard()).toEqual(['away BTC']);
  });
});

describe('the price is away', () => {
  it.each<[string, (socket: FakeSocket) => void, number]>([
    ['the socket closes', (socket) => socket.onclose?.(), 0],
    ['the socket has an error', (socket) => socket.onerror?.(), 0],
    ['a message is not JSON', (socket) => socket.raw('{"chan'), 0],
    ['nothing is heard for 10 seconds', (socket) => void (socket.answersPings = false), 11_000],
    ['pongs come and no book changes for 15 seconds', () => {}, 15_000],
  ])('when %s, and it starts again with nothing old', async (_why, stop, withinMs) => {
    const { last, heard, sockets, reader } = await following(['BTC', 'ETH']);
    real(last());
    last().say('trades', [trade('BTC', 1, START + 1)]);
    heard();
    const first = last();
    stop(first);
    await vi.advanceTimersByTimeAsync(withinMs);
    expect(heard()).toEqual(['away BTC ETH']);
    expect(first.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().subscribed()).toEqual(first.subscribed().slice(0, 7));
    last().say('l2', { u: change('BTC', [[], []], [[], []]) });
    expect(heard()).toEqual([]);
    real(last());
    last().say('trades', [trade('BTC', 1, START + 1), trade('BTC', 2, Date.now() - 500), trade('BTC', 3, Date.now() + 5, 'A')]);
    expect(heard()).toEqual([...REAL, 'prices ETH 10.0', 'trades BTC 3:sell']);
    expect(reader.status()).toMatchObject({ restarts: 1, away: ['ETH'] });
  });

  it('waits longer after each failure, up to 30 seconds', async () => {
    const { last, sockets } = await following(['BTC']);
    const waits: number[] = [];
    for (let failure = 0; failure < 8; failure += 1) {
      const [count, from] = [sockets.length, Date.now()];
      last().onclose?.();
      while (sockets.length === count) await vi.advanceTimersByTimeAsync(100);
      waits.push(Date.now() - from);
    }
    expect(waits[0]).toBeLessThanOrEqual(1_100);
    expect(waits[7]).toBeGreaterThanOrEqual(15_000);
    expect(Math.max(...waits)).toBeLessThanOrEqual(30_100);
  });

  it('a coin the exchange does not list is away and is never subscribed, because the exchange closes the stream on it', async () => {
    const { last, heard } = await following(['GONE', 'NOPE', 'BTC']);
    expect(heard()).toEqual(['away GONE NOPE']);
    expect(
      last()
        .subscribed()
        .filter((s) => /GONE|NOPE/.test(s)),
    ).toEqual([]);
  });
});

it('markets: listed, with open interest, with their margin tiers', async () => {
  const { reader, calls } = await following(['BTC'], ['xyz']);
  expect(await reader.markets()).toEqual([
    {
      coin: 'BTC',
      dex: null,
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      marginTiers: [
        { from: '0', maxLeverage: 40 },
        { from: '150000000', maxLeverage: 20 },
      ],
    },
    { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 25, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 25 }] },
    {
      coin: 'xyz:TSLA',
      dex: { name: 'xyz', fullName: 'XYZ' },
      szDecimals: 3,
      maxLeverage: 20,
      onlyIsolated: true,
      marginTiers: [{ from: '0', maxLeverage: 20 }],
    },
  ]);
  expect(calls).toHaveLength(3);
});

// Catches: a few open charts spending all the reads one address may make, a chart whose price stands still between two reads,
// and a bar that lost the trades made while the connection was gone.
it('the live trades keep an open chart right, and it is read again once a minute, once an hour for long bars, or when trades were missed', async () => {
  const MINUTE = 60_000;
  let bars = [{ t: START - MINUTE, o: '100.0', h: '101.0', l: '99.0', c: '100.0', v: '3.0', n: 1 }];
  const { reader, last, sockets, calls } = await following(['BTC'], [], (body) => (body.type === 'candleSnapshot' ? bars : listings(body)));
  real(last());
  await vi.advanceTimersByTimeAsync(0);
  const reads = () => calls.filter(({ body }) => body.type === 'candleSnapshot').length;
  const chart = async () =>
    (await reader.candles({ coin: 'BTC', interval: '1m', startMs: START - MINUTE, endMs: Date.now() })).map(
      (c) => `${(c.openMs - START) / MINUTE} ${c.open} ${c.high} ${c.low} ${c.close} ${c.volume}`,
    );
  const opened = Date.now();
  bars = [bars[0]!, { t: START, o: '100.0', h: '100.0', l: '100.0', c: '100.0', v: '1.0', n: 1 }];
  expect(await chart()).toEqual(['-1 100.0 101.0 99.0 100.0 3.0', '0 100.0 100.0 100.0 100.0 1.0']);

  const say = (tid: number, px: string, time: number) => last().say('trades', [{ ...trade('BTC', tid, time), px }]);
  /** Time passes while the exchange keeps talking and its book moves. */
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 1_000) {
      await vi.advanceTimersByTimeAsync(1_000);
      last().say('l2', book('BTC', [['99.0', `${1 + (gone % 7_000)}`]], [['101.0', '1.0']]));
      last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
    }
  };
  await pass(20_000);
  say(1, '102.0', opened + 5_000);
  say(2, '98.0', opened + 6_000);
  expect((await chart()).at(-1)).toBe('0 100.0 102.0 98.0 98.0 2');
  await pass(39_000);
  expect(reads()).toBe(1);
  await pass(2_000);
  bars = [...bars, { t: START + MINUTE, o: '98.0', h: '98.5', l: '98.0', c: '98.5', v: '0.7', n: 1 }];
  expect((await chart()).at(-1)).toBe('1 98.0 98.5 98.0 98.5 0.7');
  expect(reads()).toBe(2);
  await pass(59_000);
  say(3, '97.0', START + 2 * MINUTE);
  expect((await chart()).at(-1)).toBe('2 97.0 97.0 97.0 97.0 0.5');
  expect(reads()).toBe(2);

  last().onclose?.();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sockets).toHaveLength(2);
  last().open();
  real(last());
  await chart();
  expect(reads()).toBe(3);

  const hours = () => reader.candles({ coin: 'BTC', interval: '1h', startMs: START - 60 * MINUTE, endMs: Date.now() });
  await hours();
  await pass(3 * MINUTE);
  await hours();
  expect(reads()).toBe(4);
});
