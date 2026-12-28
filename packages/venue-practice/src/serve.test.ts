import { afterEach, expect, it, vi } from 'vitest';
import type { MarketReaderOptions } from '@intafaced/market-reader';
import { decodeVenueWire, encodeVenueWire, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { a, market, person } from './practice.testkit.js';
import { freshFiles } from './fresh-file.testkit.js';
import { PRACTICE_VENUE_ID, startPracticeServer } from './serve.js';
import { practiceTypedData } from './signing.js';

type Connect = NonNullable<MarketReaderOptions['connect']>;
type Socket = ReturnType<Connect>;
interface Asked {
  readonly method: string;
  readonly subscription?: { readonly type: string; readonly c?: string; readonly coin?: string; readonly dex?: string };
}

const freshFile = freshFiles();
const CHAIN_ID = 421_614;
const made = person('ann');
const ann = { ...made, account: { ...made.account, venueId: PRACTICE_VENUE_ID } };
const [TESLA, TSLA] = ['xyz:TSLA', 'xyz:TSLA-PERP'];
const coinOf = (name: string) => ({ name, szDecimals: 3, maxLeverage: 10, marginTableId: 10 });
const LISTS: Record<string, readonly string[]> = { '': ['BTC'], xyz: [TESLA] };
const ctxOf = (coin: string) => {
  const px = coin === TESLA ? '400.0' : '100000.0';
  return { markPx: px, oraclePx: px, prevDayPx: px, funding: '0.0', openInterest: '1.0', dayBaseVlm: '1.0', dayNtlVlm: '1.0' };
};

/** The real exchange as one connection sees it: it confirms each message in turn, and sends a whole book for each one that is asked for. */
class Exchange {
  /** What an order pays for TSLA. */
  ask = '400.1';
  /** No answer to what is asked, until it is let go. */
  holds = false;
  readonly asked: string[] = [];
  private readonly held: (() => void)[] = [];
  /** The last trades of TSLA it knows, each with its id. A subscription begins with them. */
  readonly trades: object[] = [];
  private socket: Socket | null = null;

  connect: Connect = () => {
    const socket: Socket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      close: () => undefined,
      send: (data) => {
        const { method, subscription }: Asked = JSON.parse(data);
        if (!subscription) return this.say('pong', null);
        const { type, c, coin, dex } = subscription;
        if (type === 'l2') this.asked.push(`${method} ${c}`);
        const answer = () => {
          this.say('subscriptionResponse', { method, subscription });
          if (method === 'subscribe' && type === 'trades' && coin === TESLA) this.say('trades', this.trades);
          if (method === 'subscribe' && type === 'l2' && c) this.book(c);
          if (method === 'subscribe' && type === 'assetCtxs' && dex !== undefined) this.prices(dex);
        };
        if (this.holds) this.held.push(answer);
        else answer();
      },
    };
    this.socket = socket;
    setImmediate(() => socket.onopen?.());
    return socket;
  };
  fetch: NonNullable<MarketReaderOptions['fetch']> = async (_url, { body }) => {
    const { type, dex = '' } = JSON.parse(body);
    const names = LISTS[dex] ?? [];
    const answer =
      type === 'perpDexs'
        ? [null, { name: 'xyz', fullName: 'XYZ', deployer: '0x1' }]
        : [{ universe: names.map(coinOf), marginTables: [] }, names.map(ctxOf)];
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  traded(tid: number, px: string, time = Date.now()): void {
    this.trades.push({ coin: TESLA, side: 'A', px, sz: '1.0', time, tid, users: ['0xa', '0xb'] });
  }
  cut(): void {
    this.socket?.onclose?.();
  }
  letGo(): void {
    this.holds = false;
    for (const answer of this.held.splice(0)) answer();
  }
  prices(dex: string): void {
    this.say('assetCtxs', { dex, ctxs: (LISTS[dex] ?? []).map(ctxOf) });
  }
  book(coin: string, ask = coin === TESLA ? this.ask : '100010.0', time = Date.now() - 400): void {
    const level = (px: number) => [{ px: px.toFixed(1), sz: '50.0', n: 1 }];
    this.say('l2', { s: { coin, time, levels: [level(Number(ask) - 0.2), level(Number(ask))] } });
  }
  private say(channel: string, data: unknown): void {
    const { socket } = this;
    setImmediate(() => socket?.onmessage?.({ data: JSON.stringify({ channel, data }) }));
  }
}

const closing: (() => Promise<void>)[] = [];
const start = async (exchange: Exchange, file: string) => {
  const server = await startPracticeServer({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    chainId: CHAIN_ID,
    file,
    start: '10000',
    coins: null,
    dexs: ['xyz'],
    addresses: null,
    log: () => undefined,
    reader: { connect: exchange.connect, fetch: exchange.fetch },
  });
  closing.push(server.close);
  await vi.waitFor(async () => {
    const { value } = await server.venue.markets(null);
    expect(value.filter((m) => m.kind === 'perpetual').map((m) => m.status)).toEqual(['trading', 'trading']);
  });
  return server;
};
type Server = Awaited<ReturnType<typeof start>>;
/** As the app's own service sends it. */
const submit = async ({ url }: Server, order: Awaited<ReturnType<typeof buy>>): Promise<VenueSubmitOutcome> => {
  const answer = await fetch(`${url}/submit`, { method: 'POST', body: JSON.stringify(encodeVenueWire(order)) });
  return decodeVenueWire(await answer.json());
};
const buy = async ({ venue }: Server, intent = market('buy', { amount: '1', price: '410', symbol: TSLA })) => {
  const prepared = await venue.prepare(ann.account, ann.signer, intent);
  const signature = await ann.wallet.signTypedData(practiceTypedData(PRACTICE_VENUE_ID, CHAIN_ID, prepared));
  return { prepared, signature: { digest: prepared.digest, signature, signedBy: ann.wallet.address } };
};
const refused = { definite: true, accepted: false, refusal: { code: 'feed_stale' } };
const fills = async ({ venue }: Server) => (await venue.fills(ann.account, new Date(0))).value.map(({ price }) => price);

afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  vi.useRealTimers();
});

// Catches: an update of the beta that cuts off the answer to an order which waits for its live book, so that nobody knows what became of it, and an
// exchange that says after its restart that it took that order.
it('tells the owner of a waiting order that it was refused before it closes, and says the same after the restart', async () => {
  const [exchange, file] = [new Exchange(), freshFile()];
  const first = await start(exchange, file);
  const [order, unheard] = [await buy(first), await buy(first)];
  await first.close();

  const second = await start(exchange, file);
  exchange.holds = true;
  const answer = submit(second, order);
  await vi.waitFor(() => expect(exchange.asked.at(-1)).toBe(`subscribe ${TESLA}`));
  await second.close();
  expect(await answer).toMatchObject(refused);

  exchange.letGo();
  const third = await start(exchange, file);
  expect(await submit(third, order)).toMatchObject(refused);
  expect(await fills(third)).toEqual([]);
  // One the exchange never got is taken as ever.
  expect(await submit(third, unheard)).toMatchObject({ definite: true, accepted: true });
  expect(await submit(third, unheard)).toEqual({ definite: false, reason: 'already_submitted' });
  expect(await fills(third)).toEqual([a('400.1')]);
});

// Catches: the last trades of a market with a hole after each cut of the line, and an order filled at one of those that were missed.
it('shows after a cut the trades that were missed meanwhile, and fills nothing on them', async () => {
  const exchange = new Exchange();
  const server = await start(exchange, freshFile());
  const waits = await buy(server, market('buy', { amount: '1', price: '390', symbol: TSLA, type: 'limit', timeInForce: 'GTC' }));
  expect(await submit(server, waits)).toMatchObject({ definite: true, accepted: true });
  const heard: string[] = [];
  server.venue.watchTrades(TSLA, {
    onTrades: (prints) => heard.push(prints.map(({ tradeId }) => tradeId).join(' ')),
    onRefusal: ({ code }) => heard.push(code),
  });
  exchange.cut();
  exchange.traded(1, '389.0');
  exchange.traded(2, '400.0');
  // Made after the line opens again and before the book is back.
  exchange.traded(3, '389.0', Date.now() + 60_000);
  await vi.waitFor(() => expect(heard).toContain('1 2 3'), 5_000);
  // The last thing anybody hears is that they come again.
  expect(heard).toEqual(['feed_stale', '', '1 2 3']);
  expect((await server.venue.trades(TSLA, 10)).value.map(({ tradeId }) => tradeId)).toEqual(['3', '2', '1']);
  expect(await fills(server)).toEqual([]);
});

// Catches: an order in a market that was let go, filled at the book from before that because it was still on its way.
it('never fills an order at the book of a subscription it had ended', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const exchange = new Exchange();
  const server = await start(exchange, freshFile());
  const order = await buy(server);
  const before = Date.now();
  vi.setSystemTime(before + 11 * 60_000);
  for (const dex of Object.keys(LISTS)) exchange.prices(dex);
  exchange.book('BTC', '100011.0');
  exchange.holds = true;
  await vi.waitFor(() => expect(exchange.asked.at(-1)).toBe(`unsubscribe ${TESLA}`), 5_000);
  const answer = submit(server, order);
  await vi.waitFor(() => expect(exchange.asked.at(-1)).toBe(`subscribe ${TESLA}`));
  exchange.book(TESLA, '400.1', before);
  exchange.ask = '405.0';
  exchange.letGo();
  expect(await answer).toMatchObject({ definite: true, accepted: true });
  expect(await fills(server)).toEqual([a('405')]);
});
