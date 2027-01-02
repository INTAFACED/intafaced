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
  readonly subscription?: { readonly type: string; readonly c?: string; readonly dex?: string };
}

const freshFile = freshFiles();
const CHAIN_ID = 421_614;
const made = person('ann');
const ann = { ...made, account: { ...made.account, venueId: PRACTICE_VENUE_ID } };
const [TESLA, TSLA] = ['xyz:TSLA', 'xyz:TSLA-PERP'];
const coinOf = (name: string) => ({
  name,
  szDecimals: 3,
  maxLeverage: 10,
  marginTableId: 10,
  ...(name === TESLA ? { deployerFeeScale: '1.0', growthMode: 'enabled' } : {}),
});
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
        const { type, c, dex } = subscription;
        if (type === 'l2') this.asked.push(`${method} ${c}`);
        const answer = () => {
          this.say('subscriptionResponse', { method, subscription });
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
const start = async (exchange: Exchange, file: string, more: Partial<Parameters<typeof startPracticeServer>[0]> = {}) => {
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
    ...more,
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
const buy = async ({ venue }: Server) => {
  const prepared = await venue.prepare(ann.account, ann.signer, market('buy', { amount: '1', price: '410', symbol: TSLA }));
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

// Catches: practice that no longer says that it reads which account a deposit is for, so that every payment goes out without it.
it('says beside the way in that a payment names its account', async () => {
  const route = { chainId: 84_532, token: `0x${'11'.repeat(20)}`, tokenDecimals: 6, address: `0x${'22'.repeat(20)}`, asset: 'USDC' };
  // nobody answers there, and the way in is told all the same
  const chain = { route, rpcUrl: 'http://127.0.0.1:1', isTestWallet: async () => false };
  const told = async ({ url }: Server): Promise<unknown> => (await fetch(`${url}/venue`)).json();
  const open = await told(await start(new Exchange(), freshFile(), { chain }));
  expect(open).toMatchObject({ venue: { practice: true }, deposit: { ...route, namesAccount: true } });
  expect(await told(await start(new Exchange(), freshFile()))).toMatchObject({ deposit: null });
});

// Catches: the beta, or any exchange at the real market's prices, leaving the parts of somebody's order without the stop it can set by itself.
it('covers each part that fills by itself, and leaves that to the trading service only on a made-up market', async () => {
  const told = async ({ url }: Server) => ((await (await fetch(`${url}/venue`)).json()) as { venue: Record<string, unknown> }).venue;
  expect(await told(await start(new Exchange(), freshFile()))).toMatchObject({ protectsEachFill: true });
  expect(await told(await start(new Exchange(), freshFile(), { exitsWaitForWholeEntry: true }))).not.toHaveProperty('protectsEachFill');
  for (const reader of [undefined, {}])
    await expect(start(new Exchange(), freshFile(), { exitsWaitForWholeEntry: true, reader })).rejects.toThrow('here people trade');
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
