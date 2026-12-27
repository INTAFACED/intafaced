import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ctx, fakeFetch, FakeSocket } from './fake-exchange.testkit.js';
import type { ReaderSocket } from './door.js';
import { MarketReader, type MarketReaderOptions } from './index.js';

const START = 1_797_960_000_000;
const COINS = Array.from({ length: 18 }, (_, i) => `M${i}`);
const BOOKS = ['M0', 'M1', 'M2'];
/** The market of an open chart. Its trades are among the last that go over. */
const DRAWN = 'M17';
const CHANGE_MS = 25_000;
/** The first books are there after a second, and by then the exchange has moved on. */
const SETTLED_MS = 3_000;

function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

interface Asked {
  readonly method: string;
  readonly subscription?: { readonly type: string; readonly c?: string; readonly coin?: string; readonly dex?: string };
}

/** One connection. What the exchange says comes to it in order and after its own delay, so two of them are never quite at the same moment. */
class Connection implements ReaderSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly held = new Set<string>();
  ended = false;
  /** What never comes over it. */
  silent: string | null = null;
  private lastMs = 0;

  constructor(
    private readonly exchange: Exchange,
    public lagMs: number,
  ) {}

  send(data: string): void {
    setTimeout(() => this.exchange.hears(this, JSON.parse(data)), this.lagMs);
  }
  close(): void {
    this.ended = true;
    this.held.clear();
  }
  /** The exchange ends it. */
  drop(): void {
    this.close();
    this.onclose?.();
  }
  say(channel: string, data: unknown): void {
    this.lastMs = Math.max(this.lastMs, Date.now() + this.lagMs * (0.5 + this.exchange.roll()));
    const message = JSON.stringify({ channel, data });
    setTimeout(() => this.ended || this.onmessage?.({ data: message }), this.lastMs - Date.now());
  }
}

/** A book of the exchange: each time it changes, the older one of its two best bids goes and a new one comes. */
interface State {
  readonly time: number;
  readonly no: number;
}
const bidOf = (no: number) => ({ px: `${50 + (no % 40)}.0`, sz: `${no}.0` });
const bidsOf = ({ no }: State) => [bidOf(no - 1), bidOf(no)].sort((a, b) => Number(b.px) - Number(a.px));

/** Every book, price and trade is another one than the last, so what is told late, twice or not at all shows. */
class Exchange {
  readonly connections: Connection[] = [];
  readonly books = new Map<string, State[]>(COINS.map((coin) => [coin, [{ time: START - 1_000, no: 2 }]]));
  readonly trades = new Map(COINS.map((coin) => [coin, [{ id: 0, time: START - 60_000 }]]));
  mark = 100;
  private quickMark = 100;
  /** The most subscriptions there ever were at once. */
  most = 0;
  limit = Number.POSITIVE_INFINITY;
  refused = 0;
  /** What goes wrong with the next connection. */
  spoil: ((connection: Connection) => void) | null = null;
  private lastId = 0;

  /** `markAt`: at which of eight quarters of a second the mark changes, so in some runs before the quick prices are told and in others after them. */
  constructor(
    readonly roll: () => number,
    private readonly markAt: number,
  ) {}

  connect = (): ReaderSocket => {
    const connection = new Connection(this, 20 + 300 * this.roll());
    this.connections.push(connection);
    setTimeout(() => connection.ended || connection.onopen?.(), 100);
    const { spoil } = this;
    this.spoil = null;
    spoil?.(connection);
    return connection;
  };
  get open(): readonly Connection[] {
    return this.connections.filter(({ ended }) => !ended);
  }
  get subscriptions(): number {
    return this.open.reduce((sum, { held }) => sum + held.size, 0);
  }

  hears(connection: Connection, { method, subscription }: Asked): void {
    if (connection.ended) return;
    if (!subscription) return connection.say('pong', null);
    const { type, c, coin = c ?? '', dex } = subscription;
    const key = `${type}:${coin}`;
    if (key === connection.silent) return;
    if (method === 'unsubscribe') connection.held.delete(key);
    else if (this.subscriptions >= this.limit) {
      this.refused += 1;
      return connection.say('error', 'Cannot track more than 1000 total subscriptions.');
    } else connection.held.add(key);
    this.most = Math.max(this.most, this.subscriptions);
    connection.say('subscriptionResponse', { method, subscription });
    if (method === 'unsubscribe') return;
    if (type === 'l2') connection.say('l2', this.whole(coin));
    else if (type === 'trades') connection.say('trades', this.trades.get(coin)!.slice(-30).map(this.tradeOf(coin)));
    else if (type === 'activeAssetCtx') connection.say(type, { coin, ctx: this.ctx() });
    else if (type === 'assetCtxs') connection.say(type, { dex, ctxs: COINS.map(() => this.ctx()) });
    else connection.say(type, this.quick(COINS));
  }

  /** A quarter of a second goes by. */
  step(no: number): void {
    const now = Date.now();
    for (const coin of COINS) {
      if (this.roll() < 0.5) {
        const states = this.books.get(coin)!;
        const last = states.at(-1)!;
        const next = { time: now, no: last.no + 1 };
        states.push(next);
        const gone = bidsOf(last).findIndex(({ px }) => px === bidOf(last.no - 1).px);
        const { px: p, sz: s } = bidOf(next.no);
        this.tell(`l2:${coin}`, 'l2', { u: { c: coin, t: now, r: [[gone], []], l: [[{ p, s }], []] } });
      }
      if (this.roll() < 0.3) {
        const trade = { id: (this.lastId += 1), time: now };
        this.trades.get(coin)!.push(trade);
        this.tell(`trades:${coin}`, 'trades', [this.tradeOf(coin)(trade)]);
      }
    }
    if (no % 8 === this.markAt) this.mark += 1;
    // They name only what has changed.
    if (no % 4 === 1 && this.mark !== this.quickMark) {
      this.quickMark = this.mark;
      this.tell('fastAssetCtxs:', 'fastAssetCtxs', this.quick(COINS));
    }
    if (no % 4 === 3) for (const coin of COINS) this.tell(`activeAssetCtx:${coin}`, 'activeAssetCtx', { coin, ctx: this.ctx() });
    if (no % 80 === 40) this.tell('assetCtxs:', 'assetCtxs', { dex: '', ctxs: COINS.map(() => this.ctx()) });
  }

  /** The bars its trades make. */
  bars(coin: string, fromMs: number, toMs: number) {
    const sizes = new Map<number, number>();
    for (const { time } of this.trades.get(coin)!) {
      const t = Math.floor(time / 60_000) * 60_000;
      if (t >= fromMs && time <= toMs) sizes.set(t, (sizes.get(t) ?? 0) + 0.5);
    }
    return [...sizes].map(([t, size]) => ({ t, o: '100.0', h: '100.0', l: '100.0', c: '100.0', v: String(size) }));
  }

  private tell(key: string, channel: string, data: unknown): void {
    for (const connection of this.open) if (connection.held.has(key)) connection.say(channel, data);
  }
  private whole(coin: string) {
    const state = this.books.get(coin)!.at(-1)!;
    const bids = bidsOf(state).map((level) => ({ ...level, n: 1 }));
    return { s: { coin, time: state.time, levels: [bids, [{ px: '101.0', sz: '1.0', n: 1 }]] } };
  }
  private ctx() {
    return ctx(`${this.mark}.0`);
  }
  private quick(coins: readonly string[]): string {
    const rows = Object.fromEntries(coins.map((coin) => [coin, { markPx: `${this.mark}.0`, midPx: '1.0' }]));
    return deflateRawSync(JSON.stringify(rows)).toString('base64');
  }
  private tradeOf(coin: string) {
    return ({ id, time }: { id: number; time: number }) => ({
      coin,
      side: 'B',
      px: '100.0',
      sz: '0.5',
      time,
      tid: id,
      users: ['0xa', '0xb'],
    });
  }
}

const readers: MarketReader[] = [];
async function follow(seed: number, options: Partial<MarketReaderOptions> = {}) {
  const roll = dice(seed);
  vi.spyOn(Math, 'random').mockImplementation(roll);
  const exchange = new Exchange(roll, seed % 8);
  const universe = COINS.map((name) => ({ name, szDecimals: 1, maxLeverage: 20, marginTableId: 20 }));
  let bars = 0;
  const { fetch } = fakeFetch((body) => {
    if (body.type === 'metaAndAssetCtxs') return [{ universe, marginTables: [] }, COINS.map(() => ctx('100.0'))];
    if (body.type !== 'candleSnapshot') return undefined;
    const { coin, interval, startTime, endTime } = body.req as { coin: string; interval: string; startTime: number; endTime: number };
    if (coin === DRAWN) bars += 1;
    return interval === '1m' ? exchange.bars(coin, startTime, endTime) : [];
  });
  const told = {
    books: new Map(COINS.map((coin) => [coin, [] as { time: number; bids: readonly { px: string; sz: string }[] }[]])),
    marks: new Map(COINS.map((coin) => [coin, [] as number[]])),
    trades: new Map(COINS.map((coin) => [coin, [] as number[]])),
    away: [] as string[],
    warned: [] as string[],
  };
  const reader = new MarketReader({
    dexs: [],
    fetch,
    connect: exchange.connect,
    changeAfter: { ms: CHANGE_MS },
    warn: (message) => told.warned.push(message),
    events: {
      onBook: ({ coin, timeMs: time, bids }) => told.books.get(coin)!.push({ time, bids }),
      onTrades: (coin, trades) => told.trades.get(coin)!.push(...trades.map(({ id }) => Number(id))),
      onPrices: ({ coin, mark }) => told.marks.get(coin)!.push(Number(mark)),
      onAway: (coins, why) => told.away.push(`${coins.length}: ${why}`),
    },
    ...options,
  });
  readers.push(reader);
  reader.followBooks(BOOKS);
  reader.watch(COINS);
  let steps = 0;
  /** Until the time is over or the moment has come. */
  const pass = async (ms: number, until: () => boolean = () => false) => {
    for (const endMs = Date.now() + ms; Date.now() < endMs && !until(); steps += 1) {
      exchange.step(steps);
      await vi.advanceTimersByTimeAsync(250);
    }
  };
  await pass(SETTLED_MS);
  expect(told.warned).toEqual([]);
  const steady = exchange.subscriptions;
  /** While they change, the list, the quick prices and the books stand on both connections, and eight more of the rest. */
  const both = steady + 2 + BOOKS.length + 8;
  /** The newest bars of a market as an open chart shows them, and how often they had to be read. */
  const chart = async () => {
    const endMs = Date.now();
    const rows = await reader.candles({ coin: DRAWN, interval: '1m', startMs: START, endMs });
    // The last trades may still be on their way.
    const [least, most] = [endMs - 1_000, endMs].map((toMs) => exchange.bars(DRAWN, START, toMs));
    const drawn = new Map(rows.map(({ openMs, volume }) => [openMs, Number(volume)]));
    expect(least!.length).toBeGreaterThan(0);
    for (const { t, v } of least!) expect(drawn.get(t)).toBeGreaterThanOrEqual(Number(v));
    for (const { t, v } of most!) expect(drawn.get(t) ?? 0).toBeLessThanOrEqual(Number(v));
    return bars;
  };
  return { reader, exchange, told, pass, steady, both, chart };
}
type All = Awaited<ReturnType<typeof follow>>;

/** All that the exchange said was told, once, in its order, and never something older after something newer. */
function whole({ exchange, told }: All, books: readonly string[] = BOOKS): void {
  for (const coin of books) {
    const heard = told.books.get(coin)!;
    const said = exchange.books.get(coin)!.map((state) => ({ time: state.time, bids: bidsOf(state) }));
    const from = said.findIndex(({ time }) => time === heard[0]!.time);
    expect(heard).toEqual(said.slice(from, from + heard.length));
    expect(said.length - from - heard.length).toBeLessThan(5);
  }
  for (const coin of COINS) {
    const heard = told.trades.get(coin)!;
    const said = exchange.trades.get(coin)!.map(({ id }) => id);
    const from = said.indexOf(heard[0]!);
    expect(heard).toEqual(said.slice(from, from + heard.length));
    expect(said.length - from - heard.length).toBeLessThan(5);
    // Each mark in turn. It may be told again, because the rest of a list is new.
    const marks = told.marks.get(coin)!.filter((mark, at, all) => mark !== all[at - 1]);
    expect(marks).toEqual(marks.map((_, at) => marks[0]! + at));
    expect(exchange.mark - marks.at(-1)!).toBeLessThan(2);
  }
}

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => {
  for (const reader of readers.splice(0)) reader.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// External: the exchange ends each connection after about three hours, and after each end every market is without a price for seconds.
describe('before the exchange ends a connection, another one takes over', () => {
  // Catches: a book, a price or a trade that is lost, comes twice or comes after a newer one while the markets change to the other connection, a
  // market that goes away meanwhile, and a copy that holds more than its share of the thousand subscriptions one address may have.
  it.each([1, 2, 3, 4, 5, 6])('and nobody notices: nothing is missing, twice or older (%i)', async (seed) => {
    const all = await follow(seed);
    const { exchange, reader, told, pass, steady, both } = all;
    exchange.limit = both;
    await pass(4 * CHANGE_MS);
    whole(all);
    expect(told).toMatchObject({ away: [], warned: [] });
    expect(reader.status()).toMatchObject({ restarts: 0, away: [], subscriptions: steady });
    expect(reader.status().changes).toBeGreaterThanOrEqual(3);
    expect(exchange).toMatchObject({ refused: 0, subscriptions: steady });
    expect(exchange.open).toHaveLength(1);
    expect(exchange.connections).toHaveLength(1 + reader.status().changes);
  });

  // Catches: a book of the second connection that is newer than the last one of the first and gets lost, and a price of either that comes after a newer
  // one.
  it.each<[string, (exchange: Exchange) => void, (exchange: Exchange) => void]>([
    [
      'the first one is far behind',
      ({ connections }) => (connections[0]!.lagMs = 1_400),
      ({ connections }) => (connections[0]!.lagMs = 100),
    ],
    [
      'the other one falls behind afterwards',
      () => undefined,
      ({ connections: [, other] }) => ((other!.lagMs = 1_400), setTimeout(() => (other!.lagMs = 100), 12_000)),
    ],
    [
      'one book comes three seconds after the rest',
      (exchange) => {
        exchange.spoil = (one) => {
          one.silent = 'l2:M1';
          setTimeout(() => {
            one.silent = null;
            exchange.hears(one, { method: 'subscribe', subscription: { type: 'l2', c: 'M1' } });
          }, 3_000);
        };
      },
      () => undefined,
    ],
  ])('also when %s', async (_what, before, after) => {
    const all = await follow(11);
    const { exchange, reader, told, pass, steady, both } = all;
    before(exchange);
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    after(exchange);
    await pass(15_000);
    whole(all);
    expect(told.away).toEqual([]);
    expect(reader.status()).toMatchObject({ changes: 1, away: [], subscriptions: steady });
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
  });

  // Catches: a book or a list of the first connection that is still on its way when the markets change, and comes after a newer one.
  it('what the first one still says of books and prices afterwards counts for nothing', async () => {
    const { exchange, reader, told, pass } = await follow(9);
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    const heard = () => [...told.books.values(), ...told.marks.values()].reduce((sum, { length }) => sum + length, 0);
    const [before, late] = [heard(), exchange.connections[0]!];
    const old = { coin: 'M0', time: Date.now() + 1, levels: [[{ px: '1.0', sz: '1.0', n: 1 }], [{ px: '2.0', sz: '1.0', n: 1 }]] };
    late.onmessage?.({ data: JSON.stringify({ channel: 'l2', data: { s: old } }) });
    late.onmessage?.({ data: JSON.stringify({ channel: 'assetCtxs', data: { dex: '', ctxs: COINS.map(() => ctx('1.0')) } }) });
    expect(heard()).toBe(before);
  });

  // Catches: a second connection that brings the address above its thousand subscriptions, so that the exchange refuses part of both, and prices of
  // their own that take the place it needs while every book is read.
  it.each([
    [320, 2, []],
    [400, 1, [expect.stringContaining('there is no room for both')]],
  ])('but only where the two together hold no more than one address may (%i markets)', async (markets, connections, warnings) => {
    const universe = Array.from({ length: markets }, (_, i) => ({ name: `N${i}`, szDecimals: 1, maxLeverage: 20, marginTableId: 20 }));
    const { fetch } = fakeFetch(() => [{ universe, marginTables: [] }, universe.map(() => ctx('100.0'))]);
    const [sockets, warned]: [FakeSocket[], string[]] = [[], []];
    const reader = new MarketReader({
      fetch,
      connect: (url) => sockets[sockets.push(new FakeSocket(url)) - 1]!,
      changeAfter: { ms: 7_000 },
      warn: (message) => warned.push(message),
      events: { onBook: () => undefined, onTrades: () => undefined, onPrices: () => undefined, onAway: () => undefined },
    });
    readers.push(reader);
    reader.watch(universe.map(({ name }) => name));
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    for (let second = 0; second < 8; second += 1) {
      for (let more = 0; more < 40; more += 1) sockets[0]!.confirms();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(sockets).toHaveLength(connections);
    expect(warned).toEqual(warnings);
  });

  it('also when it is not the time but the number of messages that makes it end', async () => {
    const all = await follow(7, { changeAfter: { messages: 500 } });
    await all.pass(CHANGE_MS);
    expect(all.reader.status().changes).toBeGreaterThanOrEqual(1);
    expect(all.told.away).toEqual([]);
    whole(all);
  });
});

describe('while two connections are open', () => {
  const book = (time: number, bid: string, ask: string) => ({
    s: { coin: 'M1', time, levels: [[{ px: bid, sz: '1.0', n: 1 }], [{ px: ask, sz: '1.0', n: 1 }]] },
  });
  // Catches: markets that go away because the connection that was to help them has a fault, a half-ready one that takes over, and one failure after
  // which nobody tries again until the exchange ends the first.
  it.each<[string, (connection: Connection) => void]>([
    ['never opens', (one) => (one.ended = true)],
    [
      'can’t be opened',
      (one) => {
        one.ended = true;
        throw new Error('no connection left');
      },
    ],
    ['is ended at once', (one) => setTimeout(() => one.drop(), 150)],
    ['says nothing', (one) => (one.send = () => undefined)],
    ['never brings one of the books', (one) => (one.silent = 'l2:M1')],
    ['never brings the prices', (one) => (one.silent = 'assetCtxs:')],
    ['never brings the quick prices', (one) => (one.silent = 'fastAssetCtxs:')],
    [
      'has a book that can’t be right',
      (one) => ((one.silent = 'l2:M1'), setTimeout(() => one.say('l2', book(Date.now() + 5_000, '102.0', '101.0')), 1_500)),
    ],
    [
      'is behind with one of the books',
      (one) => ((one.silent = 'l2:M1'), setTimeout(() => one.say('l2', book(START, '90.0', '91.0')), 1_500)),
    ],
    ['sends what can’t be read', (one) => setTimeout(() => one.onmessage?.({ data: '{"chan' }), 120)],
  ])('the first one stays when the other %s, and another try succeeds', async (_what, spoil) => {
    const all = await follow(11);
    const { exchange, reader, told, pass, steady, both } = all;
    exchange.spoil = spoil;
    await pass(3 * CHANGE_MS, () => exchange.connections.length === 2 || exchange.spoil === null);
    await pass(200);
    expect(reader.status().changes).toBe(0);
    await pass(120_000, () => reader.status().changes === 1);
    expect(reader.status()).toMatchObject({ changes: 1, restarts: 0, away: [] });
    await pass(10_000);
    whole(all);
    expect(told.away).toEqual([]);
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
    expect(exchange.open).toHaveLength(1);
  });

  // Catches: trades and prices that stay with a connection that is gone, and a chart that shows the minute without what was traded meanwhile.
  it('only what still came over the first one is asked for anew when the exchange ends it', async () => {
    const all = await follow(12);
    const { exchange, reader, told, pass, steady, both, chart } = all;
    const read = await chart();
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    await pass(1_000);
    exchange.connections[0]!.drop();
    await pass(12_000);
    expect(reader.status()).toMatchObject({ changes: 1, restarts: 0, away: [] });
    expect(told).toMatchObject({ away: [], warned: [] });
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
    expect(await chart()).toBeGreaterThan(read);
    for (const coin of COINS) expect(told.trades.get(coin)).toEqual([...new Set(told.trades.get(coin))].sort((a, b) => a - b));
  });

  // Catches: a chart that is read again, or counts a trade twice, each time the connection changes.
  it('an open chart is read no more often than over one connection', async () => {
    const reads = async (options: Partial<MarketReaderOptions>) => {
      const { reader, pass, chart } = await follow(17, options);
      await pass(5_000);
      for (let look = 0; look < 12; look += 1, await pass(6_000)) await chart();
      return { reads: await chart(), changes: reader.status().changes };
    };
    const one = await reads({ changeAfter: {} });
    const several = await reads({});
    expect(one.changes).toBe(0);
    expect(several.changes).toBeGreaterThanOrEqual(2);
    expect(several.reads).toBe(one.reads);
  });

  // Catches: a connection that lives on beside the new start, and an old book after it.
  it.each([
    ['before the other one took over', () => 0, 0],
    ['while the rest goes over', () => 1, 1],
  ])('the markets are away until a new start when the one that carries them ends %s', async (_when, changes, at) => {
    const { exchange, reader, told, pass, steady } = await follow(14);
    await pass(3 * CHANGE_MS, () => exchange.connections.length === 2 && reader.status().changes === changes());
    exchange.connections[at]!.drop();
    expect(told.away).toEqual([`${COINS.length}: the stream closed`]);
    expect(exchange.open).toHaveLength(0);
    await pass(10_000);
    expect(exchange.open).toHaveLength(1);
    expect(reader.status()).toMatchObject({ restarts: 1, away: [], subscriptions: steady });
    for (const coin of BOOKS) {
      const times = told.books.get(coin)!.map(({ time }) => time);
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
  });

  // Catches: a market somebody opens or leaves in just that second, which stays without its book, or keeps one that nobody needs.
  it.each([21, 22, 23])('people open and leave markets as ever, and connections end at any moment (%i)', async (seed) => {
    const all = await follow(seed);
    const { exchange, reader, told, pass } = all;
    let needed: readonly string[] = BOOKS;
    let calm = false;
    const later = (one?: Connection) => setTimeout(() => calm || one?.drop(), 2_000 * exchange.roll());
    for (let turn = 0; turn < 60; turn += 1) {
      if (exchange.roll() < 0.6) reader.followBooks((needed = COINS.filter(() => exchange.roll() < 0.3)));
      if (exchange.roll() < 0.02) later(exchange.open.at(exchange.roll() < 0.5 ? 0 : -1));
      exchange.spoil = exchange.roll() < 0.4 ? later : null;
      await pass(1_000 + 1_000 * exchange.roll());
      expect(exchange.open.length).toBeLessThanOrEqual(2);
    }
    calm = true;
    reader.followBooks((needed = [...needed, 'M5']));
    const { changes } = reader.status();
    const settled = () => exchange.open.length === 1 && reader.status().subscriptions === exchange.subscriptions;
    await pass(120_000, () => reader.status().changes > changes && settled());
    await pass(1_000);
    expect(reader.status().changes).toBeGreaterThan(changes);
    expect(reader.status().away).toEqual([]);
    for (const coin of COINS) {
      const said = new Map(exchange.books.get(coin)!.map((state) => [state.time, bidsOf(state)]));
      const heard = told.books.get(coin)!;
      expect(heard.map(({ time }) => time)).toEqual(heard.map(({ time }) => time).sort((a, b) => a - b));
      for (const { time, bids } of heard) expect(bids).toEqual(said.get(time));
      if (needed.includes(coin))
        expect(
          exchange.books.get(coin)!.length - exchange.books.get(coin)!.findIndex(({ time }) => time === heard.at(-1)!.time),
        ).toBeLessThan(6);
      expect(told.trades.get(coin)).toEqual([...new Set(told.trades.get(coin))].sort((a, b) => a - b));
    }
  });
});
