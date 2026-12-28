import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, OWN_CTXS, fakeFetch, listings, type Answers } from './fake-exchange.testkit.js';
import { MarketReader, type KeptCandles, type KeptChart, type RealCandle } from './index.js';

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
const trade = (coin: string, tid: number, time: number, side = 'B') => ({
  coin,
  side,
  px: '100.0',
  sz: '0.5',
  time,
  tid,
  users: ['0xa', '0xb'],
});

async function following(coins: readonly string[], dexs: readonly string[] = [], answers?: Answers, kept?: KeptCandles) {
  const said: string[] = [];
  const warned: string[] = [];
  const sockets: FakeSocket[] = [];
  const { fetch, calls } = fakeFetch(answers);
  const reader = new MarketReader({
    dexs,
    fetch,
    kept,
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
    const initial = first.subscribed();
    stop(first);
    await vi.advanceTimersByTimeAsync(withinMs);
    expect(heard()).toEqual(['away BTC ETH']);
    expect(first.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(last().subscribed()).toEqual(initial);
    last().say('l2', { u: change('BTC', [[], []], [[], []]) });
    expect(heard()).toEqual([]);
    real(last());
    last().say('trades', [trade('BTC', 1, START + 1), trade('BTC', 2, Date.now() - 500), trade('BTC', 3, Date.now() + 5, 'A')]);
    expect(heard()).toEqual([...REAL, 'prices ETH 10.0', 'trades BTC 3:sell']);
    expect(reader.status()).toMatchObject({ restarts: 1, away: ['ETH'] });
  });
});

// After a cut the line can lead to another server of the exchange, which may be a moment behind.
describe('a book older than the last one', () => {
  const quiet = (time: number) => book('BTC', [['99.0', '1.0']], [['101.0', '1.0']], time);
  const QUIET = 'book BTC 99.0x1.0 | 101.0x1.0';
  const cut = async () => {
    const all = await following(['BTC']);
    all.last().say('l2', quiet(START + 500));
    all.heard();
    all.last().onclose?.();
    await vi.advanceTimersByTimeAsync(1_000);
    all.last().open();
    all.heard();
    return all;
  };

  // Catches: the book of before a cut passed on as the first one after it, and the newer one never told because no step of it moved.
  it('is not passed on after a cut, and the change that makes it the newest is, also when nothing in it moved', async () => {
    const { last, heard } = await cut();
    last().say('l2', quiet(START + 499));
    expect(heard()).toEqual([]);
    last().say('l2', { u: change('BTC', [[], []], [[], []], START + 501) });
    expect(heard()).toEqual([QUIET]);
    last().say('l2', { u: change('BTC', [[], []], [[], []], START + 502) });
    expect(heard()).toEqual([]);
  });

  // Catches: a market nobody trades in just then, away for a minute until its book is read again.
  it('is asked for again after a second when nothing newer follows', async () => {
    const { last, heard } = await cut();
    last().say('l2', quiet(START + 499));
    const before = last().subscribed().length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(last().subscribed().slice(before)).toEqual(['unsubscribe l2:BTC', 'subscribe l2:BTC']);
    last().say('l2', quiet(Date.now()));
    expect(heard()).toEqual([QUIET]);
  });

  // Catches: one book with a time far ahead, after which none is new enough and the market is away for good.
  it('does not keep a market away for good when a single book had a time far ahead', async () => {
    const { last, heard, sockets } = await following(['BTC']);
    last().say('l2', quiet(START + 365 * 86_400_000));
    await vi.advanceTimersByTimeAsync(61_000);
    for (const tried = sockets.length; sockets.length === tried;) await vi.advanceTimersByTimeAsync(500);
    last().open();
    heard();
    last().say('l2', quiet(Date.now()));
    expect(heard()).toEqual([QUIET]);
  });

  // Catches: a late book put in the place of the newer one, and the next change made on it.
  it('leaves the newer one in its place', async () => {
    const { last, heard } = await following(['BTC']);
    last().say('l2', quiet(START + 500));
    last().say('l2', book('BTC', [['90.0', '1.0']], [['91.0', '1.0']], START + 499));
    last().say('l2', { u: change('BTC', [[], []], [[{ p: '99.5', s: '2.0' }], []], START + 501) });
    expect(heard()).toEqual([QUIET, 'book BTC 99.5x2.0 99.0x1.0 | 101.0x1.0']);
  });
});

// Catches: every open desk spending reads of its own on the book far from the price, and one market's book shown as another's.
it('the book in wide steps is one read for everybody who looks within five seconds', async () => {
  let coin = 'BTC';
  const asked: unknown[] = [];
  const { reader } = await following(['BTC'], [], (body) => {
    if (body.type !== 'l2Book') return listings(body);
    asked.push([body.coin, body.nSigFigs]);
    return book(coin, [['99.0', '40.0']], [['100.0', '7.0']], START).s;
  });
  const look = (figures: 3 | 4 = 3) => reader.wideBook({ coin: 'BTC', figures });
  const [one, two] = await Promise.all([look(), look()]);
  expect(one).toEqual({ coin: 'BTC', timeMs: START, bids: [{ px: '99.0', sz: '40.0' }], asks: [{ px: '100.0', sz: '7.0' }] });
  expect(two).toBe(one);
  await look(4);
  await vi.advanceTimersByTimeAsync(4_999);
  await look();
  expect(asked).toEqual([
    ['BTC', 3],
    ['BTC', 4],
  ]);
  await vi.advanceTimersByTimeAsync(1);
  coin = 'ETH';
  await expect(look()).rejects.toMatchObject({ code: 'down' });
  coin = 'BTC';
  await expect(look()).resolves.toMatchObject({ coin: 'BTC' });
  expect(asked).toHaveLength(4);
});

/** The exchange's own bars of BTC, made from every trade there was. A bar without a trade stands at the last price once a trade follows. */
class Bars {
  private readonly made: { readonly at: number; readonly px: number; readonly sz: number }[] = [];
  static readonly MS: Record<string, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '1h': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
    '1w': 604_800_000,
  };
  static readonly MONDAY = 345_600_000;

  /** Its place in the row of trades is its id. */
  trade(at: number): { readonly [key: string]: unknown } {
    const id = this.made.length;
    const px = 100 + ((id * 37) % 23);
    this.made.push({ at, px, sz: 1 + (id % 3) });
    return { ...trade('BTC', id, at), px: `${px}.0`, sz: `${1 + (id % 3)}` };
  }
  of(interval: string, fromMs: number, toMs: number): { t: number; o: string; h: string; l: string; c: string; v: string }[] {
    const ms = Bars.MS[interval]!;
    const from = interval === '1w' ? Bars.MONDAY : 0;
    const bars: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
    for (const { at, px, sz } of this.made) {
      const t = Math.floor((at - from) / ms) * ms + from;
      const last = bars.at(-1);
      if (last?.t === t) Object.assign(last, { h: Math.max(last.h, px), l: Math.min(last.l, px), c: px, v: last.v + sz });
      else {
        for (let flat = (last?.t ?? t) + ms; last && flat < t; flat += ms)
          bars.push({ t: flat, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 });
        bars.push({ t, o: px, h: px, l: px, c: px, v: sz });
      }
    }
    return bars
      .filter(({ t }) => t >= fromMs && t <= toMs)
      .map(({ t, o, h, l, c, v }) => ({ t, o: `${o}.0`, h: `${h}.0`, l: `${l}.0`, c: `${c}.0`, v: String(v) }));
  }
}

// Catches: an open chart read again at every look, which spent what all charts share (ten people stepping through 310 charts saw
// 31), and a hole or a doubled volume after a break or a restart. No type or schema sees either, and play money's funding reads the same bars.
it('an open chart is read once, and one read puts every timeframe right after a break and after a restart', async () => {
  const bars = new Bars();
  for (let at = START - 40 * 86_400_000; at < START; at += 1_333_000) bars.trade(at);
  const asked: string[] = [];
  const answers: Answers = (body) => {
    if (body.type !== 'candleSnapshot') return listings(body);
    const { interval, startTime, endTime } = body.req as { interval: string; startTime: number; endTime: number };
    asked.push(interval === '1m' && endTime - startTime >= 4_800 * 60_000 ? 'the past for a search' : interval);
    return bars.of(interval in Bars.MS ? interval : '1d', startTime, endTime);
  };
  const file = new Map<string, KeptChart>();
  const kept: KeptCandles = {
    load: () => [...file.values()],
    save: (charts) => {
      for (const chart of charts) {
        const rows = new Map([...(file.get(`${chart.coin} ${chart.interval}`)?.rows ?? []), ...chart.rows].map((row) => [row.openMs, row]));
        file.set(`${chart.coin} ${chart.interval}`, { ...chart, rows: [...rows.values()].filter((row) => row.openMs >= chart.fromMs) });
      }
    },
  };
  const live = () => following(['BTC'], [], answers, kept);
  let now = await live();
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      await vi.advanceTimersByTimeAsync(second === 0 ? 1_400 : 1_000);
      const socket = now.last();
      if (!socket.closed && socket.sent.length === 0) socket.open();
      socket.say('l2', book('BTC', [['99.0', String(1 + (second % 2))]], [['101.0', '1.0']]));
      socket.say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
      if (second % 7 === 0) socket.say('trades', [bars.trade(Date.now())]);
    }
  };
  const every = async () => {
    for (const [interval, ms] of Object.entries(Bars.MS)) {
      const startMs = Date.now() - 200 * ms;
      const rows = await now.reader.candles({ coin: 'BTC', interval, startMs, endMs: Date.now() });
      const real = bars
        .of(interval, startMs, Date.now())
        .map((r): RealCandle => ({ openMs: r.t, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v }));
      expect(rows.map((row) => ({ ...row, volume: row.volume.replace(/\.0+$/, '') }))).toEqual(real);
    }
  };
  await pass(90);
  await every();
  asked.length = 0;
  await pass(600);
  await every();
  expect(asked).toEqual([]);

  now.last().onclose?.();
  bars.trade(Date.now());
  await pass(60);
  await every();
  expect(asked).toEqual(['1m']);

  now.reader.close();
  bars.trade(Date.now());
  await vi.advanceTimersByTimeAsync(400_000);
  asked.length = 0;
  now = await live();
  await pass(60);
  await every();
  // the past that searches go through isn't kept in the file, so it is read once more
  expect(asked).toEqual(['the past for a search', '1m']);
});

// Catches: fastAssetCtxs inventing an oracle price before assetCtxs arrives, dropping live list prices when a packed frame is unreadable, or failing to move mark prices between 20s assetCtxs ticks; types and schemas do not exercise delta merging or raw-DEFLATE fallback.
it('fastAssetCtxs updates mark prices between assetCtxs ticks without inventing oracle prices, and falls back on bad frames', async () => {
  const { last, heard, warned } = await following(['BTC', 'ETH']);
  const pack = (payload: unknown) => deflateRawSync(JSON.stringify(payload)).toString('base64');
  // Before assetCtxs supplies a real oracle price, fastAssetCtxs must not emit an invented price.
  last().say('fastAssetCtxs', pack({ BTC: { markPx: '100.5', midPx: '100.4' } }));
  expect(heard()).toEqual([]);

  real(last());
  expect(heard()).toEqual([...REAL, 'prices ETH 10.0']);

  // A delta with only midPx or a zero mark is ignored; a positive markPx moves only the changed coin immediately.
  last().say('fastAssetCtxs', pack({ BTC: { midPx: '101.0' }, ETH: { markPx: '0' } }));
  expect(heard()).toEqual([]);
  last().say('fastAssetCtxs', pack({ BTC: { markPx: '101.5' }, OTHER: { markPx: '9.9' } }));
  expect(heard()).toEqual(['prices BTC 101.5']);

  // An unreadable fastAssetCtxs frame unsubscribes fastAssetCtxs and keeps assetCtxs flowing without taking coins away.
  const before = last().subscribed().length;
  last().say('fastAssetCtxs', 'not-valid-deflate');
  expect(heard()).toEqual([]);
  expect(warned.some((w) => w.includes('fast prices'))).toBe(true);
  expect(last().subscribed().slice(before)).toEqual(['unsubscribe fastAssetCtxs:']);
  last().say('assetCtxs', { dex: '', ctxs: OWN_CTXS });
  expect(heard()).toEqual(['prices BTC 100.0']);
});
