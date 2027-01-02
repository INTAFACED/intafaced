import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type UserVenueAccount } from '@intafaced/venue-contracts';
import {
  TEST_VENUE_FEE_TIERS,
  TEST_VENUE_MARKETS,
  TestVenueBookStreams,
  TestVenueTradeStreams,
  testVenueAnswerJson,
  testVenueHandler,
} from './http-server.js';
import type { TestVenueTypedData } from './signing.js';
import { TestVenueSimulator } from './simulator.js';

let servers: http.Server[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function startHandler(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return `http://127.0.0.1:${addr.port}`;
}

function makeSim(clock: () => Date = () => new Date('2026-12-24T10:00:00.000Z')): TestVenueSimulator {
  return new TestVenueSimulator({
    clock,
    markets: TEST_VENUE_MARKETS,
    feeSchedule: TEST_VENUE_FEE_TIERS,
    chainId: 84532,
  });
}

describe('what the app may read in a minute', () => {
  // Catches: charts and lists that use the whole minute up, so that the next close is declined and its review can't read the position (intafaced#23141).
  it('keeps a part for a close, one for an order and one for what their review reads, and says when it answers again', async () => {
    const sim = makeSim(() => new Date('2026-12-24T10:00:26.000Z'));
    sim.switches.weightBudgetPerMinute = 1_000;
    const url = await startHandler(testVenueHandler(sim));
    const ask = async (path: string, lane?: string) =>
      fetch(`${url}${path}`, { method: 'POST', headers: lane === undefined ? {} : { 'x-venue-lane': lane }, body: '{}' });
    const most = async (path: string, lane?: string) => {
      for (let asked = 0; asked < 200; asked += 1) if ((await ask(path, lane)).status === 429) return asked;
      return Infinity;
    };
    expect(sim.weightMinute('app')).toMatchObject({ spent: 0, limit: 1_000, left: 720 });
    expect(await most('/candles', 'person')).toBe(36);
    expect(sim.weightMinute('app')).toMatchObject({ spent: 720, left: 0 });
    expect(await most('/markets', 'person')).toBe(5);
    expect(await most('/markets', 'order')).toBe(2);
    expect(await most('/markets', 'exit')).toBe(7);
    const refused = await ask('/markets', 'exit');
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '34']);
    expect(sim.weightMinute('app').spent).toBe(1_000);
  });
});

describe('testVenueHandler stream checks and frozen-wire ETag 304', () => {
  // Catches: read-only POST traffic re-running books.check() and trades.check() on every request while streams are open.
  it('skips books.check() and trades.check() on read-only routes, and still runs them on /submit and /test/*', async () => {
    const sim = makeSim();
    const traderKey = privateKeyToAccount(keccak256(toHex('intafaced TEST venue-sim http-server trader')));
    const owner = traderKey.address.toLowerCase();
    const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(account, 'USDC', parseAmount('100000'), 'seed:trader');

    const books = new TestVenueBookStreams(sim);
    const trades = new TestVenueTradeStreams(sim);
    const bookCheck = vi.spyOn(books, 'check');
    const tradeCheck = vi.spyOn(trades, 'check');
    const url = await startHandler(testVenueHandler(sim, { books, trades }));

    const bookAbort = new AbortController();
    const tradeAbort = new AbortController();
    const [bookStreamRes, tradeStreamRes] = await Promise.all([
      fetch(`${url}/book-stream?symbol=BTC-USDC&depth=5`, { signal: bookAbort.signal }),
      fetch(`${url}/trades-stream?symbol=BTC-USDC`, { signal: tradeAbort.signal }),
    ]);
    try {
      expect(bookStreamRes.status).toBe(200);
      expect(tradeStreamRes.status).toBe(200);
      await vi.waitFor(() => {
        expect(books.open).toBe(1);
        expect(trades.open).toBe(1);
      });
      bookCheck.mockClear();
      tradeCheck.mockClear();

      const post = (path: string, body: unknown) =>
        fetch(`${url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(encodeVenueWire(body)),
        });

      expect((await fetch(`${url}/health`)).status).toBe(200);
      expect((await fetch(`${url}/venue`)).status).toBe(200);
      expect((await post('/markets', { account: null })).status).toBe(200);
      expect((await post('/balances', { account })).status).toBe(200);
      expect((await post('/positions', { account })).status).toBe(200);
      expect((await post('/open-orders', { account })).status).toBe(200);
      expect((await post('/account-summary', { account })).status).toBe(200);
      expect((await post('/fills', { account, since: new Date(0) })).status).toBe(200);
      expect((await post('/order-signer', { account, venueClientOrderId: 'cloid-1' })).status).toBe(200);

      expect(bookCheck).not.toHaveBeenCalled();
      expect(tradeCheck).not.toHaveBeenCalled();

      // Mutating /test/* routes MUST still run books.check() and trades.check().
      expect((await post('/test/switches', { venueDown: false })).status).toBe(200);
      expect(bookCheck).toHaveBeenCalledTimes(1);
      expect(tradeCheck).toHaveBeenCalledTimes(1);

      expect((await post('/test/set-mark', { symbol: 'BTC-PERP', price: parseAmount('65000') })).status).toBe(200);
      expect(bookCheck).toHaveBeenCalledTimes(2);
      expect(tradeCheck).toHaveBeenCalledTimes(2);

      // /submit MUST still run books.check() and trades.check().
      const prepared = await sim.prepare(
        account,
        { role: 'owner', address: owner },
        {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: 'limit',
          amount: parseAmount('0.1'),
          price: parseAmount('50000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: 'order:sim-http-test:1',
          builderFee: null,
        },
      );
      const typed = prepared.typedData as TestVenueTypedData;
      const signature = await traderKey.signTypedData({
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });
      const submitRes = await post('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } });
      expect(submitRes.status).toBe(200);
      expect(bookCheck).toHaveBeenCalledTimes(3);
      expect(tradeCheck).toHaveBeenCalledTimes(3);
    } finally {
      bookAbort.abort();
      tradeAbort.abort();
      await bookStreamRes.body?.cancel().catch(() => {});
      await tradeStreamRes.body?.cancel().catch(() => {});
    }
  });

  // Catches: frozen simulator answers repacked on every read or failing to return 304 with live timestamps when unchanged.
  it('caches frozen wire JSON and serves ETag + 304 Not Modified on frozen read answers until the frozen object changes', async () => {
    let now = new Date('2026-12-24T10:00:00.000Z');
    const sim = makeSim(() => now);
    const firstList = Object.freeze((await sim.markets(null)).value);
    let current = firstList;
    vi.spyOn(sim, 'markets').mockImplementation(async () => ({
      venueId: sim.venue.id,
      value: current,
      asOf: now,
      reportedAt: now,
    }));

    const boot = async () => {
      vi.resetModules();
      const fresh = await import('./http-server.js');
      return fresh.testVenueHandler(sim);
    };
    let handler = await boot();
    const url = await startHandler((req, res) => handler(req, res));
    const ask = (ifNoneMatch?: string) =>
      fetch(`${url}/markets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}) },
        body: JSON.stringify({ account: null }),
      });

    const res1 = await ask();
    expect(res1.status).toBe(200);
    const etag1 = res1.headers.get('etag');
    expect(etag1).toMatch(/^"v\d+"$/);
    const body1 = decodeVenueWire<{ value: unknown[]; asOf: Date; reportedAt: Date }>(await res1.json());
    expect(body1.value.length).toBeGreaterThan(0);

    // Same frozen list, newer clock -> 304 with empty body and live timestamps.
    now = new Date('2026-12-24T10:00:05.000Z');
    const res2 = await ask(etag1!);
    expect(res2.status).toBe(304);
    expect(await res2.text()).toBe('');
    expect(res2.headers.get('etag')).toBe(etag1);
    expect(res2.headers.get('x-venue-as-of')).toBe(now.toISOString());
    expect(res2.headers.get('x-venue-reported-at')).toBe(now.toISOString());

    // Replaced frozen list -> 200 with a fresh ETag.
    current = Object.freeze([...firstList]);
    now = new Date('2026-12-24T10:00:10.000Z');
    const res3 = await ask(etag1!);
    expect(res3.status).toBe(200);
    const etag3 = res3.headers.get('etag');
    expect(etag3).toMatch(/^"v\d+"$/);
    expect(etag3).not.toBe(etag1);
    expect(testVenueAnswerJson(Object.freeze({ ok: true }))).toBe('{"ok":true}');

    // Catches: a fresh simulator reusing its predecessor's first tag for a different list (#18626).
    // A replacement within one simulator cannot exercise a counter reset.
    current = Object.freeze(firstList.slice(1));
    handler = await boot();
    const restarted = await ask(etag1!);
    expect(restarted.status).toBe(200);
    expect(decodeVenueWire<{ value: unknown[] }>(await restarted.json()).value).toHaveLength(firstList.length - 1);
    const freshTag = restarted.headers.get('etag');
    expect(freshTag).toMatch(/^"v\d+"$/);
    expect(freshTag).not.toBe(etag1);
    expect((await ask(freshTag!)).status).toBe(304);
  });
});
