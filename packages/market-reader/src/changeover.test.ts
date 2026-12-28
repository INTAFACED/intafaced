import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ctx, fakeFetch, FakeSocket } from './fake-exchange.testkit.js';
import type { ReaderSocket } from './door.js';
import { MarketReader, type MarketReaderOptions } from './index.js';
import { saidSince, stillToTell } from './line.js';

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
  /** What never comes over it, and what the exchange says instead. */
  silent: string | null = null;
  instead: (() => void) | null = null;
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
  /** The last change of each book. */
  private readonly changes = new Map<string, unknown>();
  /** Every mark the quick prices have said. */
  readonly marks = [100];
  /** Each book and each mark of a market, in the one order in which every connection says them. */
  readonly said = new Map<string, string[]>(COINS.map((coin) => [coin, []]));
  private rests = 0;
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
    if (key === connection.silent) return method === 'subscribe' ? connection.instead?.() : undefined;
    if (method === 'unsubscribe') connection.held.delete(key);
    else if (this.subscriptions >= this.limit) {
      this.refused += 1;
      return connection.say('error', 'Cannot track more than 1000 total subscriptions.');
    } else connection.held.add(key);
    this.most = Math.max(this.most, this.subscriptions);
    connection.say('subscriptionResponse', { method, subscription });
    if (method === 'unsubscribe') return;
    if (type === 'l2') {
      connection.say('l2', this.whole(coin));
      // External: the change that made it can come after it, under the same time.
      const change = this.changes.get(coin);
      if (change && this.roll() < 0.5) connection.say('l2', change);
    } else if (type === 'trades') connection.say('trades', this.trades.get(coin)!.slice(-30).map(this.tradeOf(coin)));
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
        this.said.get(coin)!.push(`book ${next.no}`);
        const gone = bidsOf(last).findIndex(({ px }) => px === bidOf(last.no - 1).px);
        const { px: p, sz: s } = bidOf(next.no);
        const change = { u: { c: coin, t: now, r: [[gone], []], l: [[{ p, s }], []] } };
        this.changes.set(coin, change);
        this.tell(`l2:${coin}`, 'l2', change);
      }
      if (this.roll() < 0.3) {
        const trade = { id: (this.lastId += 1), time: now };
        this.trades.get(coin)!.push(trade);
        this.tell(`trades:${coin}`, 'trades', [this.tradeOf(coin)(trade)]);
      }
    }
    // Often it goes there and back, and then a price looks as if nothing had happened. It never rests for long.
    if (no % 4 === this.markAt % 4 && (this.roll() < 0.7 || (this.rests += 1) % 4 === 0)) this.mark += this.roll() < 0.5 ? 1 : -1;
    // They name only what has changed.
    if (no % 4 === 1 && this.mark !== this.marks.at(-1)) {
      this.marks.push(this.mark);
      for (const said of this.said.values()) said.push(`mark ${this.mark}`);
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
    all: new Map(COINS.map((coin) => [coin, [] as string[]])),
    away: [] as string[],
    warned: [] as string[],
  };
  const reader = new MarketReader({
    dexs: [],
    fetch,
    connect: exchange.connect,
    changeAfterMs: CHANGE_MS,
    warn: (message) => told.warned.push(message),
    events: {
      onBook: ({ coin, timeMs: time, bids }) => {
        told.books.get(coin)!.push({ time, bids });
        told.all.get(coin)!.push(`book ${Math.max(...bids.map(({ sz }) => Number(sz)))}`);
      },
      onTrades: (coin, trades) => told.trades.get(coin)!.push(...trades.map(({ id }) => Number(id))),
      onPrices: ({ coin, mark }) => {
        if (Number(mark) !== told.marks.get(coin)!.at(-1)) told.all.get(coin)!.push(`mark ${Number(mark)}`);
        told.marks.get(coin)!.push(Number(mark));
      },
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
  /** While they change, only this many stand on both connections. */
  const both = steady + 4;
  /** The newest bars of a market as an open chart shows them, and how often they had to be read. */
  const chart = async () => {
    const endMs = Date.now();
    const rows = await reader.candles({ coin: DRAWN, interval: '1m', startMs: START, endMs });
    // What is traded next is later than what the answer held.
    await vi.advanceTimersByTimeAsync(10);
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

/**
 * All that the exchange said was told, once, in its order, and never something older after something newer. `stayed`: its book came over the first
 * connection long after all marks came over the other one.
 */
function whole({ exchange, told }: All, stayed: string | null = null): void {
  for (const coin of BOOKS) {
    const heard = told.books.get(coin)!;
    const said = exchange.books.get(coin)!.map((state) => ({ time: state.time, bids: bidsOf(state) }));
    const from = said.findIndex(({ time }) => time === heard[0]!.time);
    expect(heard).toEqual(said.slice(from, from + heard.length));
    expect(said.length - from - heard.length).toBeLessThan(5);
    // A stop is judged at the mark and at the book that count together, so they never come in another order than over one connection.
    if (coin === stayed) continue;
    const [turns, all] = [exchange.said.get(coin)!, told.all.get(coin)!.slice(5)];
    const start = turns.findIndex((_, at) => all.every((one, no) => one === turns[at + no]));
    expect({ coin, inTurn: start >= 0 }).toEqual({ coin, inTurn: true });
  }
  for (const coin of COINS) {
    const heard = told.trades.get(coin)!;
    const said = exchange.trades.get(coin)!.map(({ id }) => id);
    const from = said.indexOf(heard[0]!);
    expect(heard).toEqual(said.slice(from, from + heard.length));
    expect(said.length - from - heard.length).toBeLessThan(5);
    // Each mark in turn. It may be told again, because the rest of a list is new.
    const marks = told.marks.get(coin)!.filter((mark, at, all) => mark !== all[at - 1]);
    const late = [0, 1, 2, 3].find(
      (gone) =>
        exchange.marks
          .slice(0, exchange.marks.length - gone)
          .slice(-marks.length)
          .join() === marks.join(),
    );
    expect({ coin, late }).toEqual({ coin, late: expect.any(Number) });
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
    await pass(190_000);
    await pass(60_000, () => exchange.open.length === 1 && exchange.subscriptions === steady);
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
    await pass(35_000);
    whole(all);
    expect(told.away).toEqual([]);
    expect(reader.status()).toMatchObject({ changes: 1, away: [], subscriptions: steady });
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
  });

  // Catches: a book or a list of the first connection that is still on its way when the markets change, and comes after a newer one.
  it('what the first one still says of books and prices afterwards counts for nothing', async () => {
    const { exchange, reader, told, pass } = await follow(9);
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1 && !exchange.connections[0]!.held.has('l2:M0'));
    expect(exchange.open).toHaveLength(2);
    const heard = () => [...told.books.values(), ...told.marks.values()].reduce((sum, { length }) => sum + length, 0);
    const [before, late] = [heard(), exchange.connections[0]!];
    const old = { coin: 'M0', time: Date.now() + 1, levels: [[{ px: '1.0', sz: '1.0', n: 1 }], [{ px: '2.0', sz: '1.0', n: 1 }]] };
    late.onmessage?.({ data: JSON.stringify({ channel: 'l2', data: { s: old } }) });
    late.onmessage?.({ data: JSON.stringify({ channel: 'assetCtxs', data: { dex: '', ctxs: COINS.map(() => ctx('1.0')) } }) });
    expect(heard()).toBe(before);
  });
});

/** One market or two over two connections, and what each of them says is said here. */
async function pair(names: readonly string[] = ['BTC']) {
  // The second one opens in the last seconds of a minute.
  vi.setSystemTime(START - 7_000);
  const [sockets, told]: [FakeSocket[], string[]] = [[], []];
  const universe = names.map((name) => ({ name, szDecimals: 5, maxLeverage: 40, marginTableId: 40 }));
  const { fetch } = fakeFetch(() => [{ universe, marginTables: [] }, names.map(() => ctx('400.0'))]);
  const by = (coin: string) => (coin === 'BTC' ? '' : `${coin} `);
  const reader = new MarketReader({
    fetch,
    connect: (url) => sockets[sockets.push(new FakeSocket(url)) - 1]!,
    changeAfterMs: 1_000,
    warn: () => undefined,
    events: {
      onBook: ({ coin, timeMs, bids }) => told.push(`${by(coin)}book ${timeMs - START} ${bids[0]!.sz}`),
      onTrades: () => undefined,
      onPrices: ({ coin, mark, oracle }) => told.push(`${by(coin)}${mark} ${oracle}`),
      onAway: () => told.push('away'),
    },
  });
  readers.push(reader);
  reader.watch(names);
  await vi.advanceTimersByTimeAsync(0);
  const level = (px: string, sz: string) => [{ px, sz, n: 1 }];
  const whole = (one: FakeSocket, time: number, sz: string, coin = 'BTC') =>
    one.say('l2', { s: { coin, time: START + time, levels: [level('399.0', sz), level('401.0', '1.0')] } });
  const list = (one: FakeSocket, oraclePx: string) => one.say('assetCtxs', { dex: '', ctxs: names.map(() => ctx('400.0', { oraclePx })) });
  const quick = (one: FakeSocket, ...marks: readonly string[]) => {
    for (const markPx of marks)
      one.say(
        'fastAssetCtxs',
        deflateRawSync(JSON.stringify(Object.fromEntries(names.map((name) => [name, { markPx, midPx: markPx }])))).toString('base64'),
      );
  };
  const first = sockets[0]!;
  first.open();
  first.confirms();
  list(first, '398.0');
  for (const name of names) whole(first, -7_000, '1.0', name);
  quick(first, '400.0');
  while (sockets.length < 2) await vi.advanceTimersByTimeAsync(1_000);
  const other = sockets[1]!;
  other.open();
  other.confirms();
  /** For a second each, during which the first one says a newer book. */
  const pass = async (seconds: number) => {
    for (let left = seconds; left > 0; left -= 1) {
      whole(first, Date.now() - START, `${left}.0`);
      await vi.advanceTimersByTimeAsync(1_000);
    }
  };
  /** What was told since the last time, each price only when it is another one. */
  const heard = (what: 'book' | 'mark' | 'oracle') =>
    told
      .filter((one) => one.startsWith('book') === (what === 'book'))
      .map((one) => (what === 'book' ? one : one.split(' ')[what === 'mark' ? 0 : 1]!))
      .filter((one, at, all) => one !== all[at - 1]);
  return { reader, first, other, told, whole, list, quick, pass, heard };
}

describe('what only one of the two connections has said yet', () => {
  // Catches: a stop that does not fire, because the mark went there and back while the two were compared, and only the faster one had said so.
  it.each([
    ['the first one still brings the book', []],
    ['nobody reads the book', ['no book']],
  ])('is told once and in its turn, also a mark that is back where it was, when %s', async (_what, noBook) => {
    const { reader, first, other, list, quick, pass, heard } = await pair();
    if (noBook.length > 0) reader.followBooks([]);
    quick(other, '400.0');
    await pass(6);
    quick(other, '399.8', '400.0');
    list(other, '398.0');
    expect(reader.status().changes).toBe(1);
    quick(first, '399.8', '400.0');
    for (const one of [other, first]) quick(one, '400.2');
    expect(heard('mark')).toEqual(['400.0', '399.8', '400.0', '400.2']);
  });

  // Catches: a stop that does not fire, or fills at a book that no longer counts, because the mark comes over one connection and the book over the other.
  it('and a book goes over with its marks, each in its turn', async () => {
    const { first, other, told, whole, list, quick, pass } = await pair();
    quick(other, '400.0');
    list(other, '398.0');
    await pass(6);
    await vi.advanceTimersByTimeAsync(1_000);
    other.confirms();
    whole(first, 8_000, '7.0');
    told.length = 0;
    // The other one is ahead with a mark, and behind with the book.
    quick(other, '399.8');
    whole(other, 7_000, '6.0');
    expect(told).toEqual([]);
    whole(other, 8_000, '7.0');
    expect(told.splice(0)).toEqual(['399.8 398.0']);
    expect(first.subscribed()).toContain('unsubscribe l2:BTC');
    quick(first, '399.8', '1.0');
    whole(other, 9_000, '8.0');
    quick(other, '400.0');
    expect(told).toEqual(['book 9000 8.0', '400.0 398.0']);
  });

  // Catches: the same while the other one is behind with a mark the first one has said already, or ahead with both.
  it('also when it has more than one of each to tell', async () => {
    const { first, other, told, whole, list, quick, pass } = await pair();
    quick(other, '400.0');
    list(other, '398.0');
    await pass(6);
    await vi.advanceTimersByTimeAsync(1_000);
    other.confirms();
    told.length = 0;
    quick(first, '399.9');
    whole(first, 8_000, '7.0');
    whole(other, 8_000, '7.0');
    whole(other, 8_100, '8.0');
    expect(told.splice(0)).toEqual(['399.9 398.0', 'book 8000 7.0']);
    quick(other, '399.9', '399.8');
    whole(other, 8_200, '9.0');
    expect(told).toEqual(['book 8100 8.0', '399.8 398.0', 'book 8200 9.0']);
  });

  // Catches: the same with a mark that stands in the first message of the other one, which names every market and so doesn't say what is new in it.
  it('also when the other one began with it', async () => {
    const { reader, first, other, list, quick, pass, heard } = await pair();
    list(other, '398.0');
    quick(other, '399.8', '400.0');
    expect(reader.status().changes).toBe(0);
    await pass(1);
    quick(first, '399.8', '400.0');
    await pass(6);
    for (const one of [other, first]) quick(one, '400.2');
    expect(reader.status().changes).toBe(1);
    expect(heard('mark')).toEqual(['400.0', '399.8', '400.0', '400.2']);
  });

  /** The other one has taken over, and the first one still brings the book and its marks. */
  async function withTheBook(names?: readonly string[]) {
    const all = await pair(names);
    all.quick(all.other, '400.0');
    all.list(all.other, '398.0');
    await all.pass(6);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(all.reader.status().changes).toBe(1);
    const ended = () => all.first.subscribed().filter((one) => one.startsWith('unsubscribe') && !one.includes('assetCtxs'));
    expect(ended()).toEqual([]);
    all.told.length = 0;
    return { ...all, ended };
  }

  // Catches: the same when the marks go over alone, because there is no room at the address to say them twice; and a place that is kept all the same.
  it('also when the marks go over before the book', async () => {
    const { first, other, told, quick, ended } = await withTheBook();
    quick(other, '399.8', '400.0');
    expect(told).toEqual([]);
    other.say('error', 'Cannot track more than 1000 total subscriptions.');
    expect(told).toEqual(['399.8 398.0', '400.0 398.0']);
    expect(ended()).toEqual(['unsubscribe fastAssetCtxs:']);
    quick(first, '399.8', '400.0');
    quick(other, '400.2');
    expect(told.slice(2)).toEqual(['400.2 398.0']);
  });

  // Catches: a mark that is told a second time after a newer one, because the marks went over to a connection that had not said it yet.
  it('but not to one that is still behind', async () => {
    const { first, other, told, quick, ended } = await withTheBook();
    quick(first, '399.8', '400.0');
    quick(other, '399.8');
    other.say('error', 'Cannot track more than 1000 total subscriptions.');
    expect(ended()).toEqual([]);
    quick(other, '400.0');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ended()).toEqual(['unsubscribe fastAssetCtxs:']);
    quick(other, '400.2');
    expect(told).toEqual(['399.8 398.0', '400.0 398.0', '400.2 398.0']);
  });

  // Catches: the same when it is told of a market again because another one goes over.
  it.each<[string, (other: FakeSocket, whole: (one: FakeSocket, time: number, sz: string, coin: string) => void) => void]>([
    ['a book after another', (other, whole) => whole(other, -7_000, '1.0', 'ETH')],
    ['the rest of the marks', (other) => other.say('error', 'Cannot track more than 1000 total subscriptions.')],
  ])('and of each market only once: %s', async (_what, moveEth) => {
    const { first, other, told, whole, quick } = await withTheBook(['BTC', 'ETH']);
    other.confirms();
    whole(first, 8_000, '7.0');
    told.length = 0;
    quick(other, '399.8', '400.0');
    whole(other, 8_000, '7.0');
    expect(told.splice(0)).toEqual(['399.8 398.0', '400.0 398.0']);
    moveEth(other, whole);
    expect(told).toEqual(['ETH 399.8 398.0', 'ETH 400.0 398.0']);
  });

  // Catches: the last place at the address, which the quick prices keep from a book somebody needs before any book goes over.
  it('and they give way as soon as they are all that is held twice', async () => {
    const { reader, first, other, list, quick, pass } = await pair();
    quick(other, '400.0');
    await pass(6);
    list(other, '398.0');
    expect(reader.status().changes).toBe(1);
    expect(first.subscribed()).not.toContain('unsubscribe fastAssetCtxs:');
    other.say('error', 'Cannot track more than 1000 total subscriptions.');
    expect(first.subscribed()).toContain('unsubscribe fastAssetCtxs:');
  });

  // Catches: a market whose mark stands still, because the connection that brings its book says no marks any more, or because the other one was asked
  // anew for what it has.
  it.each<[string, (first: FakeSocket) => void]>([
    ['can no longer be read', (first) => first.say('fastAssetCtxs', '%')],
    ['end with the first one', (first) => first.onclose?.()],
  ])('and the marks go on when those of the first one %s', async (_what, breaks) => {
    const { reader, first, other, told, whole, list, quick, ended } = await withTheBook();
    breaks(first);
    if (first.closed) {
      other.confirms();
      whole(other, 8_000, '7.0');
      list(other, '398.0');
    } else expect(ended()).toEqual(['unsubscribe fastAssetCtxs:']);
    quick(other, '399.8');
    expect(told.at(-1)).toBe('399.8 398.0');
    expect(other.subscribed().filter((one) => one.includes('fastAssetCtxs'))).toEqual(['subscribe fastAssetCtxs:']);
    expect(reader.status().away).toEqual([]);
  });

  // Catches: figures up to twenty seconds old that take the place of newer ones, or stay although newer ones are there.
  it.each([
    ['the other one', ['first', 'other'], '402.0'],
    ['the first one', ['other', 'first'], '401.0'],
  ])('and the newest list counts, whichever brought it (%s)', async (_who, order, newest) => {
    const { reader, first, other, list, quick, pass, heard } = await pair();
    quick(other, '400.0');
    for (const who of order) {
      if (who === 'first') list(first, '401.0');
      else list(other, '402.0');
      await pass(1);
    }
    await pass(6);
    expect(reader.status().changes).toBe(1);
    expect(heard('oracle').at(-1)).toBe(newest);
  });

  // Catches: a book that is told again, or goes back a step, because it changed twice at one time.
  it.each<[string, readonly (readonly [number, string])[]]>([
    [
      'says the same',
      [
        [8_000, '6.0'],
        [9_000, '7.0'],
        [9_000, '8.0'],
        [9_100, '9.0'],
      ],
    ],
    [
      'leaves one out',
      [
        [8_000, '6.0'],
        [9_000, '7.0'],
        [9_100, '9.0'],
      ],
    ],
  ])('no state of a book comes twice when the other one %s', async (_what, states) => {
    const { reader, first, other, told, whole, list, quick, pass, heard } = await pair();
    quick(other, '400.0');
    list(other, '398.0');
    await pass(6);
    expect(reader.status().changes).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    other.confirms();
    told.length = 0;
    for (const sz of ['7.0', '8.0']) whole(first, 9_000, sz);
    for (const [time, sz] of states) whole(other, time, sz);
    expect(heard('book')).toEqual(['book 9000 7.0', 'book 9000 8.0', 'book 9100 9.0']);
    expect(first.subscribed()).toContain('unsubscribe l2:BTC');
  });

  // Catches: a change that is put on another state than the one it belongs to, because the other one had not got as far as the first yet.
  it('nor does it come over while the other one is behind within one time', async () => {
    const { reader, first, other, told, whole, list, quick, pass, heard } = await pair();
    quick(other, '400.0');
    list(other, '398.0');
    await pass(6);
    await vi.advanceTimersByTimeAsync(1_000);
    other.confirms();
    told.length = 0;
    const change = (one: FakeSocket, gone: readonly number[], put: readonly string[]) =>
      one.say('l2', { u: { c: 'BTC', t: START + 9_000, r: [gone, []], l: [put.map((p) => ({ p, s: '1.0' })), []] } });
    // It has a second bid for a moment, and then no longer.
    for (const one of [first, other]) {
      whole(one, one === first ? 8_900 : 8_950, '7.0');
      change(one, [], ['398.0']);
      change(one, [1], []);
    }
    whole(other, 9_100, '8.0');
    expect(told).not.toContain('away');
    expect(heard('book')).toEqual(['book 8900 7.0', 'book 9000 7.0', 'book 9100 8.0']);
    expect(reader.status().away).toEqual([]);
  });

  const say = (atMs: number, text: string) => ({ atMs, place: 0, marks: [], text });
  // Catches: a change at a moment when nobody can tell what one of them has not said, and one that never comes though everything is told.
  it.each<[string, number, readonly ReturnType<typeof say>[], readonly ReturnType<typeof say>[], readonly string[] | null]>([
    ['nothing new since', 6_000, [], [], []],
    ['the same', 7_000, [say(6_100, 'a')], [say(6_000, 'a')], []],
    ['the other one says more', 7_000, [say(6_100, 'a')], [say(6_000, 'a'), say(6_900, 'b')], ['b']],
    ['the other one is behind', 7_000, [say(6_100, 'a'), say(6_900, 'b')], [say(6_200, 'a')], null],
    ['the first one said it before the other one began', 7_000, [say(-3_000, 'a')], [], []],
    ['nobody can tell yet whether the other one began with it', 4_900, [say(200, 'a')], [], null],
    ['nobody can tell whether the other one is behind', 7_000, [say(2_500, 'a')], [], null],
    ['two ways to lay them beside each other', 7_000, [say(4_500, 'a')], [say(5_800, 'a'), say(6_500, 'a')], null],
    ['the other one has left something out', 9_000, [say(6_000, 'a')], [say(7_000, 'b')], null],
  ])('and they are laid beside each other: %s', (_what, now, said, will, more) => {
    const [line, next] = [
      { quick: said, quickCount: 0, firstMarksMs: -60_000, quickPricesBroken: false },
      { quick: will, quickCount: 0, firstMarksMs: 0, quickPricesBroken: false },
    ];
    expect(stillToTell(line, next, now)?.map(({ text }) => text) ?? null).toEqual(more);
  });
});

describe('what one of the two has said since', () => {
  const say = (text: string) => ({ atMs: 0, place: 0, marks: [], text });
  const line = (count: number, texts: string, quickPricesBroken = false) => ({
    quick: [...texts].map(say),
    quickCount: count,
    firstMarksMs: 0,
    quickPricesBroken,
  });
  // Catches: a mark told twice, or not at all, long after the first ones both have said are forgotten; and one connection that waits for ever for another.
  it.each([
    ['the same', line(9, 'abc'), line(7, 'bc'), []],
    ['more', line(9, 'abc'), line(9, 'bcde'), ['d', 'e']],
    ['less', line(9, 'abc'), line(6, 'b'), null],
    ['something else, and nobody can tell what is missing', line(9, 'abc'), line(8, 'bd'), []],
    ['anything, and the first one says none any more', line(9, 'abc', true), line(6, 'b'), []],
    ['none any more', line(9, 'abc'), line(6, 'b', true), []],
  ])('%s', (_what, first, other, more) => {
    expect(saidSince(first, other, -2)?.map(({ text }) => text) ?? null).toEqual(more);
  });
});

/** One address at the exchange, whoever reads there. It counts what all connections hold and refuses what is too much, without a name. */
class Address {
  readonly held = new Map<FakeSocket, Set<string>>();
  most = 0;
  limit = 1_000;
  refused = 0;
  private seconds = 0;

  constructor(private readonly names: readonly string[]) {}

  connect = (url: string): ReaderSocket => {
    const socket = new FakeSocket(url);
    this.held.set(socket, new Set());
    const hears = (data: string) => socket.closed || this.hears(socket, JSON.parse(data));
    socket.send = (data) => setTimeout(() => hears(data), 60);
    const close = socket.close.bind(socket);
    socket.close = () => (this.held.delete(socket), close());
    setTimeout(() => socket.open(), 60);
    return socket;
  };
  get count(): number {
    return [...this.held.values()].reduce((sum, { size }) => sum + size, 0);
  }
  private hears(socket: FakeSocket, { method, subscription }: Asked): void {
    if (!subscription) return socket.say('pong', null);
    const { type, c, coin = c ?? '', dex } = subscription;
    const [held, key] = [this.held.get(socket)!, `${type}:${coin}`];
    if (method === 'unsubscribe' ? !held.delete(key) : held.has(key) || this.count >= this.limit) {
      this.refused += method === 'subscribe' ? 1 : 0;
      return socket.say('error', 'refused');
    }
    if (method === 'subscribe') held.add(key);
    this.most = Math.max(this.most, this.count);
    socket.say('subscriptionResponse', { method, subscription });
    if (method === 'subscribe' && type !== 'trades') this.says(socket, type, { coin, dex, marks: this.names });
  }
  private says(
    socket: FakeSocket,
    type: string,
    { coin, dex, marks = [] }: { readonly coin?: string; readonly dex?: string; readonly marks?: readonly string[] },
  ): void {
    if (type === 'fastAssetCtxs') {
      const rows = Object.fromEntries(marks.map((name) => [name, { markPx: `${100 + this.seconds}.0`, midPx: '1.0' }]));
      socket.say(type, deflateRawSync(JSON.stringify(rows)).toString('base64'));
    } else if (type === 'assetCtxs') socket.say(type, { dex: dex ?? '', ctxs: this.names.map(() => ctx('100.0')) });
    else if (type === 'activeAssetCtx') socket.say(type, { coin, ctx: ctx('100.0') });
    else {
      const level = (px: string) => [{ px, sz: `${1 + this.seconds}.0`, n: 1 }];
      socket.say('l2', { s: { coin, time: Date.now(), levels: [level('99.0'), level('101.0')] } });
    }
  }
  async second(): Promise<void> {
    this.seconds += 1;
    const coin = this.names[this.seconds % 20]!;
    for (const [socket, held] of this.held) {
      if (held.has(`l2:${coin}`)) this.says(socket, 'l2', { coin });
      if (held.has('fastAssetCtxs:')) this.says(socket, 'fastAssetCtxs', { marks: ['N0'] });
      if (this.seconds % 20 === 0 && held.has('assetCtxs:')) this.says(socket, 'assetCtxs', {});
    }
    await vi.advanceTimersByTimeAsync(1_000);
  }
}

// External: the exchange refuses whatever one address holds beyond 1,000 subscriptions, over all its connections.
describe('one address holds no more than it may', () => {
  /** Some copies with the same markets. Each person opens a book more in all of them; `later` is what they hold then. */
  async function copiesOf(copies: number, markets: number, books: number) {
    const names = Array.from({ length: markets }, (_, i) => `N${i}`);
    const universe = names.map((name) => ({ name, szDecimals: 1, maxLeverage: 20, marginTableId: 20 }));
    const { fetch } = fakeFetch(() => [{ universe, marginTables: [] }, names.map(() => ctx('100.0'))]);
    const [at, away]: [Address, string[]] = [new Address(names), []];
    const following = Array.from({ length: copies }, () => {
      const reader = new MarketReader({
        fetch,
        connect: at.connect,
        changeAfterMs: 600_000,
        warn: () => undefined,
        events: { onBook: () => undefined, onTrades: () => undefined, onPrices: () => undefined, onAway: (coins) => away.push(...coins) },
      });
      readers.push(reader);
      reader.followBooks(names.slice(0, books));
      reader.watch(names);
      return reader;
    });
    const until = async (seconds: number, is: () => boolean = () => false) => {
      for (let left = seconds; left > 0 && !is(); left -= 1) await at.second();
    };
    await until(25);
    expect(at.count).toBe(copies * (2 + markets + 2 * books));
    const later = at.count + copies * 16;
    const more = () => following.forEach((reader) => reader.followBooks(names.slice(0, books + 8)));
    /** What no connection holds although somebody needs it. */
    const missing = () => {
      const held = [...at.held.values()].flatMap((keys) => [...keys]);
      const needed = names.flatMap((name, no) => [`trades:${name}`, ...(no < books + 8 ? [`l2:${name}`, `activeAssetCtx:${name}`] : [])]);
      return [...following.flatMap((reader) => reader.status().away), ...needed.filter((key) => !held.includes(key))];
    };
    const changed = () => following.every((reader) => reader.status().changes > 0);
    const settled = () => changed() && at.held.size === copies && at.count === later;
    return { at, away, later, more, missing, changed, settled, until };
  }

  // Catches: a connection that takes over with everything at once, so that the exchange refuses a book somebody needs, here or in another copy beside
  // this one; and one that gives up what it needs when the address is full.
  it.each([
    ['two copies with 250 markets', { copies: 2, markets: 250, books: 96, free: null }],
    ['one copy with 400 markets', { copies: 1, markets: 400, books: 96, free: null }],
    ['two copies, and room for only two more', { copies: 2, markets: 60, books: 20, free: 2 }],
    ['two copies, and room for no more', { copies: 2, markets: 60, books: 20, free: 0 }],
  ])('while the connections change and more books are opened (%s)', async (_what, { copies, markets, books, free }) => {
    const { at, away, later, more, missing, changed, settled, until } = await copiesOf(copies, markets, books);
    if (free !== null) at.limit = later + free;
    await until(700, changed);
    await until(5);
    more();
    await until(8);
    expect(missing()).toEqual([]);
    if (free === 0) {
      await until(200);
      expect(at.count).toBe(later);
      at.limit += 2;
    }
    await until(600, settled);
    expect(at.most).toBeLessThanOrEqual(later + 4 * copies);
    expect(settled()).toBe(true);
    for (const held of at.held.values()) expect(held.size).toBe(later / copies);
    expect(away).toEqual([]);
    if (free === null) expect(at.refused).toBe(0);
  });

  // Catches: a book somebody opens just then and waits ten seconds for, because the change holds the last places at the address.
  it.each([
    ['are compared', 0, 2],
    ['change', 1, 3],
  ])('and what somebody needs goes first while they %s', async (_when, free, onOther) => {
    const { at, away, later, more, missing, settled, until } = await copiesOf(1, 60, 20);
    at.limit = later + free;
    await until(700, () => ([...at.held.values()][1]?.size ?? 0) >= onOther);
    more();
    await until(4);
    expect(at.refused).toBeGreaterThan(0);
    expect(missing()).toEqual([]);
    at.limit += 4;
    await until(900, settled);
    expect(settled()).toBe(true);
    expect(away).toEqual([]);
  });

  // Catches: a change that always takes the last place at the address from a copy beside this one, which asks again for what it needs late in a minute.
  it('and nothing is held twice in the last seconds of a minute', async () => {
    const { at, changed, settled, more, until } = await copiesOf(1, 250, 20);
    more();
    await until(700, changed);
    const late: number[] = [];
    await until(300, () => {
      if (Date.now() % 60_000 >= 52_000) late.push(at.count);
      return settled();
    });
    expect(settled()).toBe(true);
    expect(late.length).toBeGreaterThan(5);
    expect(new Set(late)).toEqual(new Set([at.count]));
  });

  // Catches: a second connection that is of no use, and holds a place somebody beside us may need.
  it('and a second one goes at once when there is no room for all it needs', async () => {
    const { at, changed, until } = await copiesOf(1, 60, 20);
    at.limit = at.count + 1;
    await until(700, () => at.held.size === 2);
    await until(2);
    expect(at.held.size).toBe(1);
    expect(changed()).toBe(false);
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
    ['never brings the prices', (one) => (one.silent = 'assetCtxs:')],
    ['never brings the quick prices', (one) => (one.silent = 'fastAssetCtxs:')],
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

  // Catches: a market that goes away, or a wrong or old book of it that counts, because one book does not come over to the other connection; and one that
  // stays behind for good.
  it.each<[string, (connection: Connection) => void]>([
    ['doesn’t come', () => undefined],
    ['is older than the last one', (one) => one.say('l2', book(START, '90.0', '91.0'))],
    ['can’t be right', (one) => one.say('l2', book(Date.now() + 20_000, '102.0', '101.0'))],
  ])('a book that %s over the other one stays with the first until it does', async (_what, instead) => {
    const all = await follow(11);
    const { exchange, reader, told, pass, steady, both } = all;
    exchange.spoil = (one) => ((one.silent = 'l2:M1'), (one.instead = () => instead(one)));
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    const [first, other] = exchange.connections;
    await pass(60_000, () => first!.held.size === 1);
    await pass(15_000);
    expect([...first!.held]).toEqual(['l2:M1']);
    whole(all, 'M1');
    expect(told.away).toEqual([]);
    other!.silent = null;
    await pass(60_000, () => exchange.open.length === 1);
    await pass(1_000);
    expect(other!.ended).toBe(false);
    whole(all, 'M1');
    expect(told).toMatchObject({ away: [], warned: [] });
    expect(reader.status()).toMatchObject({ changes: 1, restarts: 0, away: [], subscriptions: steady });
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
  });

  // Catches: a book somebody leaves in just that second, which one of the two goes on reading.
  it('what nobody needs any more ends on both', async () => {
    const { exchange, reader, pass, steady } = await follow(11);
    const onBoth = () => exchange.open.length === 2 && exchange.open.every(({ held }) => held.has('l2:M0'));
    exchange.spoil = (one) => ((one.silent = 'l2:M1'), setTimeout(() => (one.lagMs = 1_400), 9_000));
    await pass(3 * CHANGE_MS, onBoth);
    expect(onBoth()).toBe(true);
    reader.followBooks(['M1', 'M2']);
    await pass(5_000);
    expect(exchange.open.map(({ held }) => ['l2:M0', 'activeAssetCtx:M0'].filter((key) => held.has(key)))).toEqual([[], []]);
    expect(exchange.subscriptions).toBeLessThanOrEqual(steady + 2);
  });

  // Catches: one book that does not come over and keeps back all the others, because there is room for only one at a time.
  it('and keeps none of the others back when there is room for only one', async () => {
    const { exchange, reader, told, pass, steady } = await follow(11);
    exchange.limit = steady + 2;
    exchange.spoil = (one) => (one.silent = 'l2:M1');
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    await pass(150_000);
    expect(exchange.refused).toBeGreaterThan(0);
    expect([...exchange.connections[0]!.held]).toEqual(['l2:M1']);
    expect(told.away).toEqual([]);
  });

  // Catches: trades and prices that stay with a connection that is gone, a chart that shows the minute without what was traded meanwhile, and a book
  // nobody hears of any more, though it looks as if it were there.
  it.each<[string, number, readonly string[], ((connection: Connection) => void) | null]>([
    ['some seconds later', 5_000, [], null],
    ['at once', 0, ['3: the stream closed'], null],
    [
      'while one book on the other one is behind',
      4_000,
      ['1: the stream closed'],
      (one) => ((one.silent = 'l2:M1'), (one.instead = () => ((one.silent = null), one.say('l2', book(START, '90.0', '91.0'))))),
    ],
  ])('only what still came over the first one is asked for anew when the exchange ends it %s', async (_when, afterMs, away, spoil) => {
    const all = await follow(12);
    const { exchange, reader, told, pass, steady, both, chart } = all;
    const read = await chart();
    exchange.spoil = spoil;
    await pass(3 * CHANGE_MS, () => reader.status().changes === 1);
    await pass(afterMs);
    exchange.connections[0]!.drop();
    expect(told.away).toEqual(away);
    await pass(12_000);
    expect(reader.status()).toMatchObject({ changes: 1, restarts: 0, away: [] });
    expect(told).toMatchObject({ away, warned: [] });
    expect(exchange.subscriptions).toBe(steady);
    expect(exchange.most).toBeLessThanOrEqual(both);
    expect(await chart()).toBeGreaterThan(read);
    for (const coin of COINS) expect(told.trades.get(coin)).toEqual([...new Set(told.trades.get(coin))].sort((a, b) => a - b));
    for (const coin of BOOKS) {
      const times = told.books.get(coin)!.map(({ time }) => time);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(Date.now() - times.at(-1)!).toBeLessThan(4_000);
    }
  });

  // Catches: a chart that is read again, or counts a trade twice, each time the connection changes.
  it('an open chart is read no more often than over one connection', async () => {
    const reads = async (options: Partial<MarketReaderOptions>) => {
      const { reader, pass, chart } = await follow(17, options);
      await pass(5_000);
      for (let look = 0; look < 22; look += 1, await pass(6_000)) await chart();
      return { reads: await chart(), changes: reader.status().changes };
    };
    const one = await reads({ changeAfterMs: undefined });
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
    // The list, the quick prices, all trades, and a book and prices of its own for each one somebody needs.
    expect(exchange.subscriptions).toBe(2 + COINS.length + 2 * new Set(needed).size);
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
