import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AccountMove } from './account-feed.js';
import type { FetchLike, Json } from './core.js';
import { IDLE_MS, type MarketStreamSocket } from './market-stream.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const USER = '0x00000000000000000000000000000000000000aa';
const STATE = { type: 'clearinghouseState', user: USER };
const SPOT = { type: 'spotClearinghouseState', user: USER };
const ORDERS = { type: 'frontendOpenOrders', user: USER };
const HISTORY = { type: 'historicalOrders', user: USER };
const FILLS = { type: 'userFillsByTime', user: USER, startTime: 1_000, aggregateByTime: false };

type Body = Record<string, Json>;

class Reader extends HyperliquidWalletReads {
  read(body: Body) {
    return this.info(body);
  }
  placed() {
    this.user({ venueId: 'hyperliquid-testnet', owner: USER, subAccount: null });
    this.forgetOwnReads('order');
  }
}

class Socket implements MarketStreamSocket {
  sent: { method: string; subscription: Body }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
  goesLive() {
    this.onopen?.();
    for (const m of this.sent)
      if (m.method === 'subscribe')
        this.push('subscriptionResponse', { method: 'subscribe', subscription: { ...m.subscription, ignorePortfolioMargin: false } });
  }
}

const state = (time: number, size: string | null = null) => ({
  time,
  withdrawable: '10',
  assetPositions: size === null ? [] : [{ position: { coin: 'BTC', szi: size } }],
});
const order = (oid: number, sz = '1') => ({ oid, coin: 'BTC', sz, origSz: '1' });
const fill = (time: number, tid: number, coin = 'BTC') => ({ time, tid, oid: 7, coin, side: 'B', px: '10', sz: '1' });

function desk() {
  let now = 1_000_000;
  const rest: Record<string, Json> = {
    clearinghouseState: state(1),
    spotClearinghouseState: { balances: [], tokenToAvailableAfterMaintenance: [] },
    frontendOpenOrders: [],
    historicalOrders: [],
    userFees: {},
    userFillsByTime: [],
  };
  const asked: string[] = [];
  const fetch: FetchLike = async (_url, init) => {
    const { type } = JSON.parse(init.body) as { type: string };
    asked.push(type);
    return { ok: true, status: 200, text: async () => JSON.stringify(rest[type]) };
  };
  const sockets: Socket[] = [];
  const moves: AccountMove[] = [];
  const ticks: (() => void)[] = [];
  const reader = new Reader({
    fetch,
    clock: () => new Date(now),
    warn: () => {},
    accountStream: {
      onMoved: (move) => moves.push(move),
      over: {
        connect: () => {
          sockets.push(new Socket());
          return sockets.at(-1)!;
        },
        every: (_ms, tick) => {
          ticks.push(tick);
          return () => {};
        },
        after: () => () => {},
      },
    },
  });
  return {
    reader,
    rest,
    asked,
    moves,
    sockets,
    socket: () => sockets.at(-1)!,
    pass: (ms: number) => {
      now += ms;
    },
    tick: () => ticks.at(-1)!(),
    askedSince: (from: number) => asked.slice(from),
  };
}

async function liveDesk(...bodies: Body[]) {
  const d = desk();
  for (const body of bodies) await d.reader.read(body);
  d.socket().goesLive();
  d.pass(20_000);
  return d;
}

describe("the trader's own account, as the venue pushes it", () => {
  // Catches: the browser asking the venue again for what its live connection already brought, which spends the weight a
  // confirmed order needs and holds the position for ten seconds; every type is valid either way and each answer is right.
  it('serves positions, balances, open orders and fills from the pushes, with no request while they come', async () => {
    const d = await liveDesk(STATE, SPOT, ORDERS, FILLS);
    await d.reader.read(FILLS);
    const from = d.asked.length;
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(2, '1') });
    d.socket().push('spotState', { user: USER, spotState: { balances: [{ coin: 'USDC' }], tokenToAvailableAfterMaintenance: [] } });
    d.socket().push('openOrders', { user: USER, dex: '', orders: [order(5)] });
    d.socket().push('userFills', { user: USER, fills: [fill(2, 9)] });
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(3, '1') });
    d.socket().push('spotState', { user: USER, spotState: { balances: [{ coin: 'USDC' }], tokenToAvailableAfterMaintenance: [] } });
    expect(await d.reader.read(STATE)).toEqual(state(3, '1'));
    expect(await d.reader.read(SPOT)).toEqual({ balances: [{ coin: 'USDC' }], tokenToAvailableAfterMaintenance: [] });
    expect(await d.reader.read(ORDERS)).toEqual([order(5)]);
    expect(await d.reader.read({ ...FILLS, startTime: 1_000 })).toEqual([]);
    expect(await d.reader.read({ ...FILLS, startTime: 0 })).toEqual([]);
    expect(d.askedSince(from)).toEqual(['userFillsByTime']);
  });

  // Catches: the most an order may be read once and shown for minutes after a fill changed it, or read again every two seconds at a
  // weight of 20; and a stream opened for every market whose leverage the order list asks for. Each answer has the right shape.
  it('the opening room comes from the pushes, is read again after an own order, and a leverage read opens no stream (#16689)', async () => {
    const room = (size: string) => ({
      user: USER,
      coin: 'BTC',
      leverage: { type: 'cross', value: 20 },
      maxTradeSzs: [size, size],
      availableToTrade: ['1', '1'],
      markPx: '10',
    });
    const d = desk();
    Object.assign(d.rest, {
      meta: { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
      spotMeta: { tokens: [], universe: [] },
      activeAssetData: room('1'),
    });
    const account = { venueId: 'hyperliquid-testnet', owner: USER, subAccount: null };
    const largest = async () => (await d.reader.openingRoom(account, 'BTC-PERP')).value!.buy.size;
    const rooms = () => d.asked.filter((type) => type === 'activeAssetData').length;
    await d.reader.leverage(account, 'BTC-PERP');
    expect(d.sockets).toHaveLength(0);
    expect(await largest()).toBe(parseAmount('1'));
    d.socket().goesLive();
    expect(d.socket().sent).toContainEqual({ method: 'subscribe', subscription: { type: 'activeAssetData', user: USER, coin: 'BTC' } });
    d.socket().push('activeAssetData', room('2'));
    d.pass(5_000);
    expect(await largest()).toBe(parseAmount('2'));
    await d.reader.leverage(account, 'BTC-PERP');
    expect(rooms()).toBe(1);
    d.rest.activeAssetData = room('3');
    d.reader.forgetOwnReads('order');
    expect(await largest()).toBe(parseAmount('3'));
    expect(rooms()).toBe(2);
    d.pass(11_000);
    expect(await largest()).toBe(parseAmount('3'));
    expect(rooms()).toBe(3);
  });

  // Catches: a push made before a fill drawn after it, so a position the trader just opened vanishes or never shows until the
  // next push; the shapes are the same and only their times tell them apart.
  it('after a fill, asks once for the state the fill made instead of serving an older push', async () => {
    const d = await liveDesk(STATE, FILLS);
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(50) });
    d.moves.length = 0;
    const from = d.asked.length;
    d.rest.clearinghouseState = state(61, '1');
    d.socket().push('userFills', { user: USER, fills: [fill(60, 1), fill(60, 2)] });
    expect(d.moves.map((m) => m.what)).toEqual(['fills', 'state']);
    expect(await d.reader.read(STATE)).toEqual(state(61, '1'));
    expect(d.askedSince(from)).toEqual(['clearinghouseState']);
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(55) });
    expect(await d.reader.read(STATE)).toEqual(state(61, '1'));
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(70, '1') });
    expect(await d.reader.read(STATE)).toEqual(state(70, '1'));
    expect(d.askedSince(from)).toEqual(['clearinghouseState']);
  });

  // Catches: a cancelled order or a stop that fired staying on the chart and in the list until the order list is asked again;
  // nothing else says an order ended, and a list with it in is as valid as one without.
  it('an order that ended leaves the list at once, stays out of an older push, and a part fill changes what is left of it', async () => {
    const d = await liveDesk(ORDERS);
    d.socket().push('openOrders', { user: USER, dex: '', orders: [order(5), order(6)] });
    d.moves.length = 0;
    const from = d.asked.length;
    d.socket().push('orderUpdates', [
      { order: { oid: 5, coin: 'BTC', sz: '1' }, status: 'reduceOnlyCanceled', statusTimestamp: 1 },
      { order: { oid: 6, coin: 'BTC', sz: '0.4' }, status: 'open', statusTimestamp: 1 },
      { order: { oid: 90, coin: 'BTC', sz: '1' }, status: 'open', statusTimestamp: 1 },
      { order: { oid: 90, coin: 'BTC', sz: '0' }, status: 'filled', statusTimestamp: 1 },
    ]);
    expect(d.moves).toEqual([{ user: USER, what: 'orders', outdated: ['historicalOrders'] }]);
    expect(await d.reader.read(ORDERS)).toEqual([order(6, '0.4')]);
    d.socket().push('openOrders', { user: USER, dex: '', orders: [order(5), order(6, '0.4')] });
    expect(await d.reader.read(ORDERS)).toEqual([order(6, '0.4')]);
    expect(d.askedSince(from)).toEqual([]);
  });

  // Catches: the second stop of a crash told as nothing or as an ordinary sale, because the order history kept from the first one
  // still lists it as waiting.
  it('every stop that fills has the order history asked again, however soon after the last one', async () => {
    const d = await liveDesk(ORDERS);
    const stop = (oid: number) => ({ ...order(oid), isTrigger: true });
    d.socket().push('openOrders', { user: USER, dex: '', orders: [stop(5), stop(6), order(7)] });
    const outdated = (oid: number) => {
      d.moves.length = 0;
      d.socket().push('orderUpdates', [{ order: { oid, coin: 'BTC', sz: '0' }, status: 'filled', statusTimestamp: 1 }]);
      return d.moves.flatMap((move) => move.outdated);
    };
    expect(outdated(5)).toEqual(['historicalOrders']);
    expect(outdated(6)).toEqual(['historicalOrders']);
    expect(outdated(7)).toEqual([]);
  });

  // Catches: a stop moved from another screen showing as no stop at all, its old line gone and its new one not yet pushed;
  // the update names an order the list has never held and no type says so.
  it('an order the list has never held is read from the venue at once, at most once in ten seconds', async () => {
    const d = await liveDesk(ORDERS);
    d.socket().push('openOrders', { user: USER, dex: '', orders: [order(5)] });
    const from = d.asked.length;
    d.rest.frontendOpenOrders = [order(8)];
    const moved = [
      { order: { oid: 5, coin: 'BTC', sz: '1' }, status: 'canceled', statusTimestamp: 1 },
      { order: { oid: 8, coin: 'BTC', sz: '1' }, status: 'open', statusTimestamp: 1 },
    ];
    d.socket().push('orderUpdates', moved);
    expect(await d.reader.read(ORDERS)).toEqual([order(8)]);
    d.socket().push('openOrders', { user: USER, dex: '', orders: [order(8)] });
    d.socket().push('orderUpdates', [{ order: { oid: 9, coin: 'BTC', sz: '1' }, status: 'open', statusTimestamp: 2 }]);
    expect(await d.reader.read(ORDERS)).toEqual([order(8)]);
    expect(d.askedSince(from)).toEqual(['frontendOpenOrders']);
  });

  // Catches: the desk's own order leaving the figures from before it on screen because a push still counted as fresh; the
  // server's cache drops them on a submit and this one has to as well.
  it("after the trader's own order every figure it can change is asked again, and the ones it cannot are kept", async () => {
    const fees = { type: 'userFees', user: USER };
    const d = await liveDesk(STATE, SPOT, ORDERS, HISTORY, fees);
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(50) });
    d.socket().push('openOrders', { user: USER, dex: '', orders: [] });
    const from = d.asked.length;
    d.reader.placed();
    for (const body of [STATE, SPOT, ORDERS, HISTORY, fees]) await d.reader.read(body);
    expect(d.askedSince(from).sort()).toEqual(['clearinghouseState', 'frontendOpenOrders', 'historicalOrders', 'spotClearinghouseState']);
  });

  // Catches: a balance the venue answers with a field its push leaves out, read as if the field were empty; both shapes parse.
  it('a push with less in it than the venue answers is not served', async () => {
    const d = await liveDesk(SPOT);
    d.socket().push('spotState', { user: USER, spotState: { balances: [] } });
    const from = d.asked.length;
    expect(await d.reader.read(SPOT)).toEqual(d.rest.spotClearinghouseState);
    expect(d.askedSince(from)).toEqual(['spotClearinghouseState']);
  });

  // Catches: figures frozen on screen after the live connection drops or goes quiet, since the last push stays valid data.
  it('when the pushes stop or the connection drops, reads go back to asking the venue', async () => {
    const d = await liveDesk(STATE);
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(50) });
    d.pass(10_000);
    const from = d.asked.length;
    await d.reader.read(STATE);
    d.socket().push('clearinghouseState', { user: USER, dex: '', clearinghouseState: state(60) });
    expect(await d.reader.read(STATE)).toEqual(state(60));
    d.socket().onclose?.();
    expect(await d.reader.read(STATE)).toEqual(state(1));
    expect(d.askedSince(from)).toEqual(['clearinghouseState', 'clearinghouseState']);
  });

  // Catches: a page that may not open the connection trying every five seconds for as long as the desk is open, each time an
  // error in the console and one of the thirty connections a minute the venue allows.
  it('a connection that never opens is tried less and less often', async () => {
    const d = desk();
    for (let second = 0; second < 600; second += 1) {
      await d.reader.read(STATE);
      d.socket().onclose?.();
      d.pass(1_000);
    }
    expect(d.sockets.length).toBeGreaterThan(2);
    expect(d.sockets.length).toBeLessThan(9);
  });

  // Catches: an account the trader left still being followed, which counts against the ten the venue lets one address follow.
  it('stops following an account nobody has asked about for two minutes', async () => {
    const d = await liveDesk(STATE);
    d.pass(IDLE_MS);
    d.socket().push('pong', null);
    d.tick();
    expect(
      d
        .socket()
        .sent.filter((m) => m.method === 'unsubscribe')
        .map((m) => m.subscription.type),
    ).toEqual(['clearinghouseState', 'userFills', 'orderUpdates']);
  });
});
