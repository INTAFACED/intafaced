import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { MarketReaderError } from '@intafaced/market-reader';
import { pastDoor, type PastDoorOptions } from './past-door.js';

const HOUR = 3_600_000;
let server: http.Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

const candle = { openMs: 0, open: '1.10', high: '2', low: '1', close: '1.50', volume: '7' };
async function door(more: Partial<PastDoorOptions['reader']> = {}) {
  const past = pastDoor({
    isReal: true,
    clock: () => 99,
    coins: () => ['BTC', 'CASHCAT'],
    widestStops: () => ({ CASHCAT: '2.7' }),
    market: async () => ({ sizeDecimals: 5, bid: '10', ask: null }),
    seconds: async () => null,
    reader: {
      pastCandles: async () => [candle],
      pastFunding: async () => ({ rows: [{ timeMs: HOUR + 12, rate: '-0.00001', premium: null }], isFull: true }),
      ...more,
    },
  });
  server = http.createServer((req, res) => {
    if (!past(req, res)) res.writeHead(418).end('{}');
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return async (path: string, init?: RequestInit) => {
    const res = await fetch(`http://127.0.0.1:${address.port}${path}`, init);
    return [res.status, await res.json()] as const;
  };
}

it('gives candles, funding and a market as they were published, digit for digit', async () => {
  const ask = await door();
  expect(await ask('/past/market?coin=BTC')).toEqual([
    200,
    { coin: 'BTC', network: 'mainnet', nowMs: 99, sizeDecimals: 5, bid: '10', ask: null },
  ]);
  expect(await ask(`/past/candles?coin=BTC&interval=1h&from=0&to=${HOUR}`)).toEqual([200, { rows: [[0, '1.10', '2', '1', '1.50', '7']] }]);
  expect(await ask(`/past/funding?coin=BTC&from=0&to=${9 * HOUR}`)).toEqual([200, { rates: [[HOUR + 12, '-0.00001']], next: HOUR + 13 }]);
  expect(await ask('/past/coins')).toEqual([200, { coins: ['BTC', 'CASHCAT'], widestStops: { CASHCAT: '2.7' } }]);
  expect(await ask('/health')).toEqual([418, {}]);
});

it('is for this machine, only reads, and knows only what is listed', async () => {
  const ask = await door();
  for (const name of ['x-forwarded-for', 'cf-connecting-ip', 'origin'])
    expect((await ask('/past/market?coin=BTC', { headers: { [name]: 'https://elsewhere.example' } }))[0], name).toBe(403);
  expect((await ask('/past/market?coin=BTC', { method: 'POST', body: '{}' }))[0]).toBe(405);
  expect((await ask('/past/market?coin=NOPE'))[0]).toBe(404);
  expect((await ask('/past/accounts?coin=BTC&from=0&to=1'))[0]).toBe(404);
  for (const query of ['from=0', 'from=-1&to=5', 'from=5&to=5', 'from=a&to=b', 'from=0&to=1e9'])
    expect((await ask(`/past/candles?coin=BTC&interval=1h&${query}`))[0], query).toBe(400);
});

it('says when the reader refuses, when it cannot read, and when too many wait', async () => {
  const isAsked = vi.fn();
  const ask = await door({
    pastCandles: async ({ interval }) => {
      throw new MarketReaderError(interval === '7m' ? 'refused' : 'down', 'no');
    },
    pastFunding: () => (isAsked(), new Promise(() => undefined)),
  });
  expect((await ask('/past/candles?coin=BTC&interval=7m&from=0&to=9'))[0]).toBe(400);
  expect((await ask('/past/candles?coin=BTC&interval=1h&from=0&to=9'))[0]).toBe(503);
  const gone = new AbortController();
  const waiting = Array.from({ length: 6 }, () => ask('/past/funding?coin=BTC&from=0&to=9', { signal: gone.signal }).catch(() => 'gone'));
  await vi.waitFor(() => expect(isAsked).toHaveBeenCalledTimes(6));
  expect(await ask('/past/market?coin=BTC')).toEqual([503, { error: 'busy' }]);
  gone.abort();
  await Promise.all(waiting);
});

// Catches: a strategy that trades and is told to come again, because others read months.
it('has places of its own for whoever has to decide now, and asks for them first', async () => {
  const turns: (string | undefined)[] = [];
  const ask = await door({
    pastCandles: async ({ turn }) => (turns.push(turn), [candle]),
    pastFunding: ({ signal }) =>
      new Promise((_, leaves) => {
        turns.push('waits');
        signal?.addEventListener('abort', () => leaves(new Error('TEST: gone')));
      }),
  });
  const gone = new AbortController();
  const waiting = Array.from({ length: 6 }, () => ask('/past/funding?coin=BTC&from=0&to=9', { signal: gone.signal }).catch(() => 'gone'));
  await vi.waitFor(() => expect(turns).toHaveLength(6));
  expect((await ask('/past/candles?coin=BTC&interval=1h&from=0&to=9'))[0]).toBe(503);
  expect((await ask('/past/market?coin=BTC&now=1'))[0]).toBe(200);
  expect((await ask('/past/candles?coin=BTC&interval=1h&from=0&to=9&now=1'))[0]).toBe(200);
  gone.abort();
  await Promise.all(waiting);
  await vi.waitFor(async () => expect((await ask('/past/candles?coin=BTC&interval=1h&from=0&to=9'))[0]).toBe(200));
  expect(turns.slice(6)).toEqual(['first', 'follow']);
});
