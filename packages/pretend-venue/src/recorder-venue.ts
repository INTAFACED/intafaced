import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { candles } from './market-data.js';
import { Stream, type Book } from './stream.js';
import { newest } from './view.js';
import { World } from './world.js';
import { dictOf } from './dict.js';
import { portOf } from './port.js';
import { sure } from '@intafaced/feature-kit';

/** The market recorder's own pretend venue, on our world: the same members, so its tests can use this one instead. */

export interface FakeTrade {
  readonly coin: string;
  readonly side: 'B' | 'A';
  readonly px: string;
  readonly sz: string;
  readonly time: number;
  readonly hash: string;
  readonly tid: number;
  readonly users: readonly [string, string];
}
const isTrade = (row: object): row is FakeTrade => 'coin' in row && 'px' in row && 'sz' in row && 'users' in row;
export type FakeLevel = [px: string, sz: string];
export interface FakeBook {
  readonly time: number;
  readonly bids: FakeLevel[];
  readonly asks: FakeLevel[];
}
type Only = number | readonly number[];

/** Its books and markets are the test's own, as texts; the clock, the trades and the candles are the world's. */
class OwnBooks extends Stream {
  constructor(
    world: World,
    private readonly venue: RecorderVenue,
  ) {
    super(world, () => newest(world), Infinity);
    this.unknownMarket = 'error';
    for (const channel of ['l2Book', 'bbo', 'activeAssetCtx']) this.quiet.add(channel);
  }
  protected override hasMarket(coin: string): boolean {
    return this.venue.coins.some((c) => c.name === coin);
  }
  protected override bookOf(coin: string): Book {
    return this.venue.books.get(coin) ?? { time: this.venue.now(), bids: [], asks: [] };
  }
  /** Told again also when only its time is new. */
  protected override isSameBook(coin: string, a: Book, b: Book): boolean {
    return a === b || !this.venue.books.has(coin);
  }
}

export class RecorderVenue {
  readonly requests: { path: string; type: unknown }[] = [];
  readonly books = new Map<string, FakeBook>();
  coins: { name: string; volume: string; isDelisted?: boolean }[] = [{ name: 'BTC', volume: '1000' }];
  restLength = 10;
  refusing = false;
  /** Length of its shortest candles. A minute in life. */
  candleMs = 60_000;
  readonly stream: Stream;

  private isHanging = false;
  private clock = { ahead: 0, rate: 1, since: Date.now() };
  private readonly server: Server;
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly raw = new Set<Socket>();
  private pulse: NodeJS.Timeout | undefined;
  private nextTid = 700_000_000_000_000;

  constructor(readonly world = new World()) {
    const ahead = (): number => Math.floor(this.clock.ahead + (Date.now() - this.clock.since) * (this.clock.rate - 1));
    Object.defineProperty(world, 'aheadMs', { get: ahead });
    this.stream = new OwnBooks(world, this);
    this.server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += String(chunk)));
      request.on('end', () => {
        const ask = dictOf(JSON.parse(body || '{}'));
        this.requests.push({ path: request.url ?? '', type: ask.type });
        if (this.refusing) return void response.writeHead(503).end();
        const answer = request.url === '/info' ? this.info(ask) : null;
        response.writeHead(answer === null ? 422 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      });
    });
    this.server.on('connection', (socket) => {
      this.raw.add(socket);
      socket.on('close', () => this.raw.delete(socket));
    });
    this.server.on('upgrade', (request, socket, head) => {
      if (this.refusing) return void socket.destroy();
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.stream.accept(ws);
        if (this.isHanging) this.stream.hang(true, this.stream.numberOf(ws));
      });
    });
  }

  private info(ask: Record<string, unknown>): unknown {
    if (ask.type === 'recentTrades') {
      const all = this.trades.get(String(ask.coin)) ?? [];
      return all.slice(Math.max(0, all.length - this.restLength)).reverse();
    }
    if (ask.type === 'metaAndAssetCtxs')
      return [{ universe: this.coins.map(({ volume: _volume, ...c }) => c) }, this.coins.map((c) => ({ dayNtlVlm: c.volume }))];
    if (ask.type !== 'candleSnapshot') return null;
    const { coin, startTime, endTime } = dictOf(ask.req);
    return candles(this.world, {
      view: newest(this.world),
      coin: String(coin),
      interval: '1m',
      startTime: Number(startTime),
      endTime: Number(endTime),
      ms: this.candleMs,
    });
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    // Some market always moves. The recorder proves what it has by the times in such messages.
    this.pulse = setInterval(() => {
      const data = { coin: 'PULSE', time: this.now(), bbo: [{ px: '1', sz: '1', n: 1 }, null] };
      this.stream.sendAll(JSON.stringify({ channel: 'bbo', data }));
    }, 25);
    return `http://127.0.0.1:${portOf(this.server)}`;
  }
  async close(): Promise<void> {
    clearInterval(this.pulse);
    this.stream.close();
    for (const socket of this.raw) socket.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }

  now(): number {
    return Date.now() + this.world.aheadMs;
  }
  /** Moves its clock, or lets it run faster or slower from here on. */
  setClock(ahead: number, rate = 1): void {
    this.clock = { ahead, rate, since: Date.now() };
  }

  /** Every trade by its market, oldest first. */
  get trades(): Map<string, FakeTrade[]> {
    const all = new Map<string, FakeTrade[]>();
    for (const { row } of this.world.trades) {
      if (!isTrade(row)) throw new Error('a row among the trades is none');
      const trade = row;
      const list = all.get(trade.coin);
      if (list) list.push(trade);
      else all.set(trade.coin, [trade]);
    }
    return all;
  }
  get listLength(): number {
    return this.stream.tradesListed;
  }
  set listLength(length: number) {
    this.stream.tradesListed = length;
  }
  get losesAfterConfirming(): number {
    return this.stream.losesAfterConfirming;
  }
  set losesAfterConfirming(count: number) {
    this.stream.losesAfterConfirming = count;
  }
  get delay(): (connection: number) => number {
    return this.stream.delay;
  }
  set delay(travel: (connection: number) => number) {
    this.stream.delay = travel;
  }
  get echoing(): boolean {
    return this.stream.isEchoing;
  }
  set echoing(on: boolean) {
    this.stream.isEchoing = on;
  }
  get hanging(): boolean {
    return this.isHanging;
  }
  set hanging(on: boolean) {
    this.isHanging = on;
    this.stream.hang(on);
  }
  get connectionsMade(): number {
    return this.stream.connectionsMade;
  }
  get sockets(): WebSocket[] {
    return this.stream.sockets;
  }
  subscriptions(socket: WebSocket): string[] {
    return this.stream.subscriptions(socket);
  }
  drop(which: 'all' | number): void {
    this.stream.drop(which);
  }
  send(
    type: string,
    { coin, message, only, late = 0 }: { coin: string; message: string; only?: Only | undefined; late?: number | undefined },
  ): void {
    this.stream.send(`${type}|${coin}`, { message, only, lateMs: late });
  }

  makeTrade(px: string, sz: string, over: Partial<FakeTrade> = {}): FakeTrade {
    const tid = (this.nextTid += 7);
    const users = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`] as const;
    return { coin: 'BTC', side: tid % 2 ? 'B' : 'A', px, sz, time: this.now(), hash: `0x${tid.toString(16)}`, tid, users, ...over };
  }
  /** Trades happen whether or not anybody is connected. */
  trade(trades: readonly FakeTrade[], only?: Only, late = 0): void {
    const told = only === undefined ? null : this.numbers([only].flat());
    this.stream.fate = (connection) => ({ isLost: told !== null && !told.includes(connection), lateMs: late });
    this.world.step(() => trades.forEach((t) => this.world.addTrade({ ...t })));
    this.stream.fate = () => ({});
  }
  /** The numbers of the connections at these places among the open ones. */
  private numbers(places: readonly number[]): number[] {
    const { sockets } = this;
    return places.map((at) => this.stream.numberOf(sockets[at]));
  }

  book(
    coin: string,
    {
      bids,
      asks,
      time = this.now(),
      only,
    }: { bids: [string, string][]; asks: [string, string][]; time?: number | undefined; only?: Only | undefined },
  ) {
    const side = (levels: [string, string][]) => levels.map(([px, sz], i) => ({ px, sz, n: i + 1 }));
    const data = { coin, time, levels: [side(bids), side(asks)] };
    this.send('l2Book', { coin, message: JSON.stringify({ channel: 'l2Book', data }), only });
    return data;
  }
  /** The book is now this. Every connection on `l2` gets the change; those named in `lost` do not, though the venue thinks so. */
  change(
    coin: string,
    {
      bids,
      asks,
      over = {},
    }: { bids: FakeLevel[]; asks: FakeLevel[]; over?: { time?: number; lost?: number[]; twice?: boolean; form?: 'u' | 'c' } | undefined },
  ): FakeBook {
    const book = { time: over.time ?? this.now(), bids, asks };
    this.books.set(coin, book);
    const lost = this.numbers(over.lost ?? []);
    this.stream.l2Form = over.form ?? 'c';
    this.stream.fate = (connection) => ({ isLost: lost.includes(connection), isDoubled: over.twice === true });
    this.stream.look();
    this.stream.fate = () => ({});
    return book;
  }
  /** The same book on `l2Book`: what rebuilt books are checked against. */
  fullBook(coin: string, over: Partial<FakeBook> = {}, only?: Only): void {
    const book = { ...sure(this.books.get(coin)), ...over };
    this.book(coin, { bids: book.bids, asks: book.asks, time: book.time, only });
  }
  bbo(
    coin: string,
    { bid, ask, time = this.now() }: { bid: [string, string] | null; ask: [string, string] | null; time?: number | undefined },
  ) {
    const level = (l: [string, string] | null) => (l ? { px: l[0], sz: l[1], n: 1 } : null);
    const data = { coin, time, bbo: [level(bid), level(ask)] };
    this.send('bbo', { coin, message: JSON.stringify({ channel: 'bbo', data }) });
    return data;
  }
  funding(coin: string, rate: string) {
    const ctx = {
      funding: rate,
      openInterest: '46891.83476',
      prevDayPx: '45125.0',
      dayNtlVlm: '3165751605.8',
      premium: '-0.0003508464',
      oraclePx: '45604.0',
      markPx: '45592.0',
      midPx: '45587.5',
    };
    this.send('activeAssetCtx', { coin, message: JSON.stringify({ channel: 'activeAssetCtx', data: { coin, ctx } }) });
    return ctx;
  }
}
