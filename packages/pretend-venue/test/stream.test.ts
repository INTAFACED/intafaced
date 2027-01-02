/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import { EventEmitter, once } from 'node:events';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { cancelOrder, fillPart, moveMarks, placeOrders, type Wire } from '../src/engine.js';
import { setCandles, trade } from '../src/market-data.js';
import { RecorderVenue } from '../src/recorder-venue.js';
import { Stream } from '../src/stream.js';
import { asOf, newest, type View } from '../src/view.js';
import { World } from '../src/world.js';

const T = 20_000 * 86_400_000;
const USER = `0x${'a'.repeat(40)}`;

interface Heard {
  channel: string;
  data: any;
}
/** A connection without a network: what is sent is there at once. */
class Wired extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  readonly raw: string[] = [];
  send(text: string): void {
    this.raw.push(text);
  }
  terminate(): void {
    this.readyState = 3;
    this.emit('close');
  }
  close(): void {
    this.terminate();
  }
  say(what: unknown): void {
    this.emit('message', typeof what === 'string' ? what : JSON.stringify(what));
  }
  subscribe(...all: Record<string, unknown>[]): this {
    for (const subscription of all) this.say({ method: 'subscribe', subscription });
    return this;
  }
  /** What came since the last time, without confirmations. */
  heard(): Heard[] {
    return this.raw
      .splice(0)
      .map((text) => JSON.parse(text) as Heard)
      .filter((m) => m.channel !== 'subscriptionResponse');
  }
}
function connect(stream: Stream): Wired {
  const ws = new Wired();
  const socket: any = ws;
  stream.accept(socket);
  return ws;
}
function make(viewOf?: (world: World, connection: number) => View) {
  const world = new World({ startAt: T });
  const stream = new Stream(world, (n) => (viewOf ? viewOf(world, n) : newest(world)));
  return { world, stream, ws: connect(stream) };
}
const order = (over: Partial<Wire>): Wire => ({ a: 0, b: true, p: '51000', s: '0.1', r: false, t: { limit: { tif: 'Ioc' } }, ...over });
const place = (world: World, wire: Wire) =>
  placeOrders(world, { account: world.account(USER), wires: [wire], grouping: 'na', builder: null });
afterEach(() => void vi.useRealTimers());

describe('questions', () => {
  it('are confirmed the way the venue does', () => {
    const { ws } = make();
    ws.subscribe({ type: 'l2Book', coin: 'BTC' });
    expect(JSON.parse(ws.raw[0] ?? '')).toEqual({
      channel: 'subscriptionResponse',
      data: { method: 'subscribe', subscription: { type: 'l2Book', coin: 'BTC', nSigFigs: null, mantissa: null, fast: false } },
    });
    ws.heard();
    ws.say({ method: 'ping' });
    ws.subscribe({ type: 'l2Book', coin: 'BTC' }, { type: 'candle', coin: 'BTC', interval: '7m' }, { type: 'userFills', user: '0x12' });
    ws.say('nonsense');
    ws.say('null');
    expect(ws.raw[0]).toBe('{"channel":"pong"}');
    expect(ws.heard().map((m) => m.data)).toEqual([
      undefined,
      'Already subscribed: {"type":"l2Book","coin":"BTC"}',
      'Invalid subscription {"type":"candle","coin":"BTC","interval":"7m"}',
      'Invalid subscription {"type":"userFills","user":"0x12"}',
      'Error parsing JSON into valid websocket request: nonsense',
      'Error parsing JSON into valid websocket request: null',
    ]);
  });

  it('about an unknown market end the connection', () => {
    const { ws, stream } = make();
    ws.subscribe({ type: 'trades', coin: 'NOPE' });
    expect([ws.raw, stream.sockets]).toEqual([[], []]);
  });

  it('end what they name and nothing else', () => {
    const { ws, world, stream } = make();
    ws.subscribe({ type: 'trades', coin: 'BTC' }, { type: 'trades', coin: 'ETH' });
    ws.say({ method: 'unsubscribe', subscription: { type: 'trades', coin: 'BTC' } });
    expect(stream.subscriptions(stream.sockets[0]!)).toEqual(['trades|ETH']);
    ws.heard();
    trade(world, { coin: 'BTC', price: '1', size: '1', side: 'B' });
    trade(world, { coin: 'ETH', price: '2', size: '1', side: 'B' });
    expect(ws.heard().map((m) => m.data[0].coin)).toEqual(['ETH']);
  });

  it('are for at most ten users', () => {
    const { ws, stream } = make();
    const users = Array.from({ length: 11 }, (_, i) => `0x${String(i).padStart(40, '0')}`);
    ws.subscribe(...users.map((user) => ({ type: 'orderUpdates', user })));
    expect(ws.heard()).toEqual([{ channel: 'error', data: 'Cannot track more than 10 total users.' }]);
    expect(stream.subscriptions(stream.sockets[0]!)).toHaveLength(10);
  });
});

describe('a market', () => {
  it('trades: the last thirty, oldest first, then each change as it comes', () => {
    const { ws, world } = make();
    for (let i = 1; i <= 32; i += 1) trade(world, { coin: 'BTC', price: String(i), size: '1', side: 'B' });
    ws.subscribe({ type: 'trades', coin: 'BTC' });
    const [first] = ws.heard();
    expect(first?.data.map((t: { px: string }) => t.px)).toEqual(Array.from({ length: 30 }, (_, i) => `${i + 3}.0`));
    world.step(() => {
      trade(world, { coin: 'BTC', price: '40', size: '1', side: 'B' });
      trade(world, { coin: 'BTC', price: '41', size: '1', side: 'B' });
    });
    expect(ws.heard().map((m) => m.data.map((t: { px: string }) => t.px))).toEqual([['40.0', '41.0']]);
  });

  it('l2Book twice a second at most; bbo only when it changes', () => {
    const { ws, world } = make();
    ws.subscribe({ type: 'l2Book', coin: 'BTC' }, { type: 'bbo', coin: 'BTC' });
    const [book, ...rest] = ws.heard();
    expect(rest).toEqual([]);
    expect(book?.data).toMatchObject({
      coin: 'BTC',
      time: T,
      levels: [
        [{ px: '49999.0', sz: '0.2', n: 1 }, {}, {}, {}, {}, {}],
        [{ px: '50001.0' }, {}, {}, {}, {}, {}],
      ],
    });
    world.advance(499);
    expect(ws.heard()).toEqual([]);
    world.advance(1);
    expect(ws.heard().map((m) => [m.channel, m.data.time])).toEqual([['l2Book', T + 500]]);
    moveMarks(world, { BTC: '60000' });
    expect(ws.heard()).toEqual([
      {
        channel: 'bbo',
        data: { coin: 'BTC', time: T + 500, bbo: [expect.objectContaining({ px: '59999.0' }), expect.objectContaining({ px: '60001.0' })] },
      },
    ]);
  });

  it('l2: the whole book, then changes that lead to the next one', () => {
    const { ws, world, stream } = make();
    world.setBook('BTC', {
      bids: [
        ['1', '1'],
        ['2', '2'],
      ],
      asks: [['1', '3']],
    });
    ws.subscribe({ type: 'l2', c: 'BTC' });
    expect(ws.heard()[0]?.data.s).toEqual({
      coin: 'BTC',
      time: T,
      levels: [
        [
          { px: '49500.0', sz: '1.0', n: 1 },
          { px: '49000.0', sz: '2.0', n: 2 },
        ],
        [{ px: '50500.0', sz: '3.0', n: 1 }],
      ],
    });
    const next = { c: 'BTC', t: T, l: [[{ p: '49000.0', s: '5.0' }], []], r: [[0], []] };
    world.setBook('BTC', { bids: [['2', '5']], asks: [['1', '3']] });
    expect(JSON.parse(inflateRawSync(Buffer.from(ws.heard()[0]?.data.c, 'base64')).toString())).toEqual(next);
    stream.l2Form = 'u';
    world.setBook('BTC', {
      bids: [
        ['1', '1'],
        ['2', '5'],
      ],
      asks: [['1', '3']],
    });
    expect(ws.heard()[0]?.data).toEqual({ u: { c: 'BTC', t: T, l: [[{ p: '49500.0', s: '1.0' }], []], r: [[], []] } });
  });

  it('candle: nothing at first, then one for each trade, and the last word after its close', () => {
    const { ws, world } = make();
    trade(world, { coin: 'ETH', price: '7', size: '1', side: 'B' });
    setCandles(world, {
      coin: 'BTC',
      interval: '1m',
      rows: [
        [T, 10, 12, 9, 11, 4],
        [T + 60_000, 11, 11, 11, 11, 4],
      ],
    });
    ws.subscribe({ type: 'candle', coin: 'ETH', interval: '1m' }, { type: 'candle', coin: 'BTC', interval: '1m' });
    expect(ws.heard()).toEqual([]);
    trade(world, { coin: 'ETH', price: '8', size: '1', side: 'B' });
    expect(ws.heard()).toEqual([
      { channel: 'candle', data: { t: T, T: T + 59_999, s: 'ETH', i: '1m', o: '7.0', c: '8.0', h: '8.0', l: '7.0', v: '2.0', n: 2 } },
    ]);
    world.advance(60_000);
    expect(ws.heard().map((m) => [m.data.t - T, m.data.c, m.data.v])).toEqual([
      [0, '11.0', '4.0'],
      [60_000, '11.0', '1.0'],
    ]);
  });

  it('allMids after five seconds, activeAssetCtx at once and every second', () => {
    const { ws, world } = make();
    ws.subscribe({ type: 'allMids' }, { type: 'activeAssetCtx', coin: 'ETH' });
    expect(ws.heard().map((m) => [m.channel, m.data.coin, m.data.ctx.markPx])).toEqual([['activeAssetCtx', 'ETH', '2000.0']]);
    for (let i = 0; i < 5; i += 1) world.advance(1_000);
    const heard = ws.heard();
    expect(heard.map((m) => m.channel).sort()).toEqual([...Array.from({ length: 5 }, () => 'activeAssetCtx'), 'allMids']);
    expect(Object.keys(heard.find((m) => m.channel === 'allMids')?.data.mids)).toEqual(['BTC', 'ETH', 'SOL', 'ISO', 'OLD']);
  });

  it('every market at once: the whole list each second, and packed only the marks that moved', () => {
    const { ws, world } = make();
    ws.subscribe({ type: 'assetCtxs', dex: '' }, { type: 'fastAssetCtxs' });
    const marks = (data: unknown): unknown => JSON.parse(inflateRawSync(Buffer.from(String(data), 'base64')).toString());
    const first = ws.heard();
    expect(first.map((m) => m.channel)).toEqual(['assetCtxs', 'fastAssetCtxs']);
    expect(first[0]?.data.ctxs[1].markPx).toBe('2000.0');
    expect(marks(first[1]?.data)).toMatchObject({ BTC: { markPx: '50000.0' }, ETH: { markPx: '2000.0' } });
    moveMarks(world, { ETH: '2100' });
    world.advance(1_000);
    const next = ws.heard();
    expect(next.filter((m) => m.channel === 'fastAssetCtxs').map((m) => marks(m.data))).toEqual([{ ETH: { markPx: '2100.0' } }]);
  });
});

describe('an account', () => {
  const user = USER;
  it('what it has comes at once, after each change of its own, and every five seconds without one', () => {
    const { ws, world } = make();
    world.deposit(USER, '100000');
    ws.subscribe(...['clearinghouseState', 'openOrders', 'spotState'].map((type) => ({ type, user, dex: '' })));
    const said = () => ws.heard().map((m) => [m.channel, m.data.user]);
    const all = ['clearinghouseState', 'openOrders', 'spotState'].map((c) => [c, USER]);
    expect(said()).toEqual(all);
    place(world, order({ p: '40000', t: { limit: { tif: 'Gtc' } } }));
    const [, orders] = ws.heard();
    expect(orders?.data).toMatchObject({ dex: '', orders: [{ coin: 'BTC', limitPx: '40000.0', isTrigger: false }] });
    world.advance(4_000);
    expect(said()).toEqual([]);
    world.advance(1_000);
    expect(said()).toEqual(all);
  });
  it('the leverage and the room in one market come for each market by itself, at once and after each change of its own', () => {
    const { ws, world } = make();
    world.deposit(USER, '100000');
    ws.subscribe(...['BTC', 'ETH'].map((coin) => ({ type: 'activeAssetData', user, coin })));
    const heard = ws.heard();
    expect(heard.map((m) => [m.channel, m.data.user, m.data.coin])).toEqual(['BTC', 'ETH'].map((coin) => ['activeAssetData', USER, coin]));
    expect(heard[0]?.data.leverage.value).toBeGreaterThan(0);
    place(world, order({}));
    expect(ws.heard().length).toBeGreaterThan(0);
  });
  it('first what there was, then what is new; orders and events only what is new', () => {
    const { ws, world } = make();
    world.deposit(USER, '100000');
    place(world, order({}));
    world.payFunding('BTC', '0.0001');
    ws.subscribe(
      ...['userFills', 'userFundings', 'userNonFundingLedgerUpdates', 'orderUpdates', 'userEvents'].map((type) => ({ type, user })),
    );
    const first = ws.heard();
    expect(first.map((m) => [m.channel, m.data.isSnapshot, m.data.user])).toEqual(
      ['userFills', 'userFundings', 'userNonFundingLedgerUpdates'].map((c) => [c, true, USER]),
    );
    expect(first[0]?.data.fills).toMatchObject([{ px: '50001.0', sz: '0.1' }]);
    const paid = { time: T, coin: 'BTC', usdc: '-0.5', szi: '0.1', fundingRate: '0.0001', nSamples: null };
    expect(first[1]?.data.fundings).toEqual([paid]);
    expect(first[2]?.data.nonFundingLedgerUpdates).toMatchObject([{ delta: { type: 'deposit', usdc: '100000.0' } }]);

    world.payFunding('BTC', '0.0001');
    world.deposit(USER, '5');
    const next = ws.heard();
    expect(next).toEqual([
      { channel: 'userFundings', data: { user, fundings: [paid] } },
      { channel: 'user', data: { funding: paid } },
      {
        channel: 'userNonFundingLedgerUpdates',
        data: { user, nonFundingLedgerUpdates: [expect.objectContaining({ delta: { type: 'deposit', usdc: '5.0' } })] },
      },
    ]);
  });

  it('orders: open, filled in parts, cancelled', () => {
    const { ws, world } = make();
    world.deposit(USER, '100000');
    ws.subscribe({ type: 'orderUpdates', user });
    const states = () => ws.heard().map((m) => m.data.map((o: any) => [o.order.oid, o.status, o.order.sz, o.order.origSz]));
    world.next.fills = 4n * 10n ** 16n;
    place(world, order({}));
    expect(states()).toEqual([
      [
        [1001, 'open', '0.1', '0.1'],
        [1001, 'filled', '0.06', '0.1'],
      ],
    ]);
    place(world, order({ p: '40000', t: { limit: { tif: 'Gtc' } } }));
    fillPart(world, 1002, '0.03');
    cancelOrder(world, world.account(USER), (o) => o.oid === 1002);
    expect(states()).toEqual([[[1002, 'open', '0.1', '0.1']], [[1002, 'open', '0.07', '0.1']], [[1002, 'canceled', '0.07', '0.1']]]);
    place(world, order({ p: '40000' }));
    expect(states()).toEqual([[[1003, 'iocCancelRejected', '0.1', '0.1']]]);
  });

  it('a liquidation, and the stop that went with it', () => {
    const { ws, world } = make();
    world.deposit(USER, '3000');
    place(world, order({ s: '1' }));
    const trigger = { isMarket: true, triggerPx: '10000', tpsl: 'sl' };
    place(world, order({ b: false, r: true, s: '1', p: '9000', t: { trigger } }));
    ws.subscribe({ type: 'userEvents', user });
    moveMarks(world, { BTC: '47000' });
    const events = ws.heard().map((m) => m.data);
    expect(events.map((e) => Object.keys(e)[0])).toEqual(['fills', 'liquidation', 'nonUserCancel']);
    expect(events[1].liquidation).toMatchObject({ liquidated_user: USER, liquidated_ntl_pos: '47000.0', liquidated_account_value: '0.0' });
    expect(events[2].nonUserCancel).toEqual([{ coin: 'BTC', oid: 1002 }]);
  });
});

describe('servers and the way', () => {
  it('one behind tells every step late, with its old times; one that stands still says nothing', () => {
    const { ws, world, stream } = make((w, n) =>
      n === 0 ? newest(w) : n === 1 ? asOf(w, Math.max(T, w.now() - 3_000)) : { change: 1, time: T },
    );
    world.deposit(USER, '100000');
    const [behind, still] = [connect(stream), connect(stream)];
    for (const c of [ws, behind, still]) c.subscribe({ type: 'trades', coin: 'BTC' }, { type: 'orderUpdates', user: USER }).heard();
    world.advance(1_000);
    place(world, order({ p: '40000', t: { limit: { tif: 'Gtc' } } }));
    cancelOrder(world, world.account(USER), () => true);
    trade(world, { coin: 'BTC', price: '9', size: '1', side: 'B' });
    const told = ws.heard();
    expect(told.map((m) => m.channel)).toEqual(['orderUpdates', 'orderUpdates', 'trades']);
    world.advance(2_999);
    trade(world, { coin: 'BTC', price: '10', size: '1', side: 'B' });
    expect(ws.heard()[0]?.data[0].time).toBe(T + 3_999);
    expect(behind.heard()).toEqual([]);
    world.advance(1);
    const late = behind.heard();
    expect(late.filter((m) => m.channel === 'trades')).toEqual(told.filter((m) => m.channel === 'trades'));
    expect(late.filter((m) => m.channel === 'orderUpdates')).toEqual(told.filter((m) => m.channel === 'orderUpdates'));
    expect(still.heard()).toEqual([]);
  });

  it('messages can be lost, doubled, slow and late, and a slow one is not overtaken', () => {
    vi.useFakeTimers();
    const { ws, world, stream } = make();
    ws.subscribe({ type: 'trades', coin: 'BTC' }).heard();
    const prices = () => ws.heard().map((m) => m.data[0].px);
    stream.fate = () => ({ isLost: true });
    trade(world, { coin: 'BTC', price: '1', size: '1', side: 'B' });
    stream.fate = () => ({ isDoubled: true });
    trade(world, { coin: 'BTC', price: '2', size: '1', side: 'B' });
    expect(prices()).toEqual(['2.0', '2.0']);
    stream.fate = () => ({});
    stream.delay = () => 100;
    trade(world, { coin: 'BTC', price: '3', size: '1', side: 'B' });
    stream.delay = () => 0;
    trade(world, { coin: 'BTC', price: '4', size: '1', side: 'B' });
    stream.fate = () => ({ lateMs: 50 });
    trade(world, { coin: 'BTC', price: '5', size: '1', side: 'B' });
    stream.fate = () => ({});
    trade(world, { coin: 'BTC', price: '6', size: '1', side: 'B' });
    vi.advanceTimersByTime(99);
    expect(prices()).toEqual([]);
    vi.advanceTimersByTime(51);
    expect(prices()).toEqual(['3.0', '4.0', '6.0', '5.0']);
  });

  it('a connection that hangs hears and says nothing, and loses nothing', () => {
    const { ws, world, stream } = make();
    const other = connect(stream).subscribe({ type: 'trades', coin: 'BTC' });
    ws.subscribe({ type: 'trades', coin: 'BTC' }).heard();
    other.heard();
    stream.hang(true, 0);
    trade(world, { coin: 'BTC', price: '1', size: '1', side: 'B' });
    ws.say({ method: 'ping' });
    expect([ws.heard().length, other.heard().length]).toEqual([0, 1]);
    stream.hang(false);
    expect(ws.heard().map((m) => m.channel)).toEqual(['trades', 'pong']);
  });

  it('a connection is lost after its confirmation, dropped, or closed after a silent minute', () => {
    vi.useFakeTimers();
    const { ws, world, stream } = make();
    stream.losesAfterConfirming = 1;
    ws.subscribe({ type: 'trades', coin: 'BTC' });
    expect([ws.raw.length, stream.sockets.length]).toEqual([1, 0]);
    const [a, b] = [connect(stream), connect(stream)];
    stream.drop(0);
    expect([a.readyState, b.readyState, stream.connectionsMade]).toEqual([3, 1, 3]);
    vi.advanceTimersByTime(60_000);
    world.advance(1);
    expect(b.readyState).toBe(1);
    vi.advanceTimersByTime(1);
    world.advance(1);
    expect(b.readyState).toBe(3);
  });
});

it('the market recorder can use it over a real connection', async () => {
  const venue = new RecorderVenue();
  const url = await venue.listen();
  try {
    venue.setClock(5_000);
    const made = venue.makeTrade('45000', '0.1');
    venue.trade([made]);
    const ws = new WebSocket(`${url.replace('http', 'ws')}/ws`);
    const heard: Heard[] = [];
    ws.on('message', (data) => heard.push(JSON.parse(String(data)) as Heard));
    await once(ws, 'open');
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2', c: 'BTC' } }));
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } }));
    await vi.waitFor(() => expect(heard.filter((m) => m.channel === 'trades')).toEqual([{ channel: 'trades', data: [made] }]));
    expect(venue.subscriptions(venue.sockets[0]!)).toEqual(['l2|BTC', 'trades|BTC']);
    const book = venue.change('BTC', { bids: [['44999.0', '1']], asks: [], over: { form: 'u', twice: true } });
    await vi.waitFor(() => expect(heard.filter((m) => m.data?.u)).toHaveLength(2));
    expect(heard.find((m) => m.data?.u)?.data.u).toEqual({ c: 'BTC', t: book.time, l: [[{ p: '44999.0', s: '1' }], []], r: [[], []] });
    const ask = async (body: unknown) => (await fetch(`${url}/info`, { method: 'POST', body: JSON.stringify(body) })).json();
    expect(await ask({ type: 'recentTrades', coin: 'BTC' })).toEqual([made]);
    const t = made.time - (made.time % 60_000);
    expect(await ask({ type: 'candleSnapshot', req: { coin: 'BTC', startTime: t, endTime: t } })).toMatchObject([
      { t, n: 1, v: '0.1', h: '45000.0' },
    ]);
    expect(made.time - Date.now()).toBeGreaterThan(3_000);
  } finally {
    await venue.close();
  }
});
