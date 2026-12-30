import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/money-math';
import { Venue } from '../../src/market/venue.js';

const HOUR = 3_600_000;
let server: http.Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});
/** A reader of past prices that always gives this answer. */
async function answering(body: unknown, status = 200): Promise<Venue> {
  server = http.createServer((_req, res) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)));
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('no port');
  return new Venue(`http://127.0.0.1:${at.port}`);
}
const candle = (hour: number, change: Partial<Record<'o' | 'h' | 'l' | 'c' | 'v', unknown>> = {}): unknown[] => {
  const { o, h, l, c, v } = { o: '100', h: '120', l: '90', c: '101', v: '5', ...change };
  return [hour * HOUR, o, h, l, c, v];
};
const read = async (...rows: unknown[][]) => (await answering({ rows })).candles('BTC', '1h', { from: HOUR, to: 4 * HOUR });

describe('candles', () => {
  it('come in order, and only the ones that were asked for', async () => {
    expect((await read(candle(3), candle(0), candle(1), candle(4), candle(2))).map(([t]) => t / HOUR)).toEqual([1, 2, 3]);
  });
  it.each([
    ['a high under its close', candle(1, { h: '100.5' })],
    ['a low above its open', candle(1, { l: '100.1' })],
    ['a price of zero', candle(1, { l: '0' })],
    ['a price that is a number', candle(1, { c: 101 })],
    ['a price below zero', candle(1, { l: '-90' })],
    ['a price written another way', candle(1, { h: '1.2e2' })],
    ['a time between two candles', [HOUR + 1, '100', '120', '90', '101', '5']],
  ])('%s is no candle', async (_what, row) => {
    await expect(read(row)).rejects.toMatchObject({ code: 'lab.source_wrong' });
  });
  it('the same one twice is refused', async () => {
    await expect(read(candle(1), candle(1, { c: '102' }))).rejects.toMatchObject({ code: 'lab.source_wrong' });
  });
});

describe('funding', () => {
  it('belongs to its hour, also when it was written down a moment later', async () => {
    const venue = await answering({
      rates: [
        [HOUR + 47, '0.0001'],
        [2 * HOUR + 3, '-0.0002'],
        [9 * HOUR, '1'],
      ],
      next: null,
    });
    expect(await venue.fundingPage('BTC', HOUR, 4 * HOUR)).toEqual({
      rates: [
        [HOUR, '0.0001'],
        [2 * HOUR, '-0.0002'],
      ],
      next: null,
    });
  });
  it('that never gets further is refused, instead of asked for without an end', async () => {
    const venue = await answering({ rates: [[HOUR, '0.0001']], next: HOUR });
    await expect(venue.fundingPage('BTC', HOUR, 4 * HOUR)).rejects.toMatchObject({ code: 'lab.source_wrong' });
  });
});

describe('a market', () => {
  const market = { coin: 'BTC', network: 'mainnet', nowMs: 5, sizeDecimals: 5, bid: '99.5', ask: null };
  it('without a price now has none, and not zero', async () => {
    expect(await (await answering(market)).market('BTC')).toEqual({
      network: 'mainnet',
      time: 5,
      sizeDecimals: 5,
      bid: parseAmount('99.5'),
      ask: null,
    });
  });
  it.each([
    ['lab.source_wrong', 200, { ...market, coin: 'ETH' }],
    ['lab.source_wrong', 200, { ...market, network: 'testnet' }],
    ['lab.market_unknown', 404, { error: 'not found' }],
    ['lab.source_down', 503, { error: 'busy' }],
  ])('%s for an answer of %i', async (code, status, body) => {
    await expect((await answering(body, status)).market('BTC')).rejects.toMatchObject({ code });
  });
  it('nobody there', async () => {
    await expect(new Venue('http://127.0.0.1:1').market('BTC')).rejects.toMatchObject({ code: 'lab.source_down' });
  });
});
