/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { VenueClient } from '../../src/venue/client.js';

/** What this service asks outside, and that it asks nothing while nobody has said how much it may. */
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const PLACES = {
  venueUrl: 'http://venue.test',
  explorerUrl: 'http://explorer.test',
  appFilesUrl: 'http://files.test',
  arbitrumUrl: 'http://arbitrum.test/rpc',
};
const user = `0x${'1'.repeat(40)}`;
const client = (share: number | null, answer: (body: any) => unknown = () => [], isAfterAnother = false) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push(url);
    return Response.json(answer(JSON.parse(String(init.body ?? '{}'))));
  });
  return { asked, venue: new VenueClient(PLACES, share, isAfterAnother) };
};
const EVERYTHING: readonly [string, (venue: VenueClient) => Promise<unknown>][] = [
  ['http://venue.test/info', (venue) => venue.for('me').info({ type: 'userFillsByTime', user, startTime: 0 })],
  ['http://venue.test/info', (venue) => venue.for('me').together(100, (reader) => reader.info({ type: 'portfolio', user }))],
  ['http://venue.test/info', (venue) => venue.now('me')],
  ['http://explorer.test/explorer', (venue) => venue.for('me').explorer({ type: 'userDetails', user })],
  ['http://files.test/Mainnet/builder_fills/app/20261220.csv.lz4', (venue) => venue.for('me').appFile('app/20261220.csv.lz4')],
  ['http://arbitrum.test/rpc', (venue) => venue.for('me').arbitrum('eth_getTransactionReceipt', ['0x1'])],
];
it.each(EVERYTHING)('%s: asked with a share, and never without one', async (url, ask) => {
  const some = client(1_000, () => ({ time: 1 }));
  await ask(some.venue);
  expect(some.asked).toEqual([url]);
  const none = client(null);
  await expect(ask(none.venue)).rejects.toThrow('no share of the limit');
  expect(none.asked).toEqual([]);
});

it('nothing else in this service asks anybody', () => {
  const src = new URL('../../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
  const asks = files.flatMap((name) => {
    const text = readFileSync(new URL(name.replaceAll('\\', '/'), src), 'utf8');
    const found = text.match(/\bfetch\(|\bWebSocket\b|from '(node:)?(https?|net|tls|dgram|undici|axios)'/g) ?? [];
    return found.map((what) => `${name.replaceAll('\\', '/')}: ${what}`);
  });
  expect(asks).toEqual(['venue/client.ts: fetch(']);
});

it('whoever asks with a start date does not wait for a share that is used up', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  const { venue, asked } = client(50, ({ type }) => (type === 'exchangeStatus' ? { time: 5_000 } : Array(2_000).fill({})));
  await venue.for('me').info({ type: 'userFillsByTime', user, startTime: 0 });
  // The next read has to wait for more than two minutes, and the clock doesn't.
  const next = venue.for('me').info({ type: 'portfolio', user });
  expect(await venue.now('me')).toBe(5_000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(140_000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(10_000);
  await next;
  expect(asked).toHaveLength(3);
});

const byType = ({ type }: { type: string }): unknown => (type === 'exchangeStatus' ? { time: 5_000 } : []);
it('the clock is in the share: there is always room for it, and never for more than the share', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  const { venue, asked } = client(150, byType);
  // Seven of 20 points are 140, and an eighth would be 160.
  for (let i = 0; i < 9; i++) void venue.for('me').info({ type: 'portfolio', user });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(asked).toHaveLength(7);
  expect(await venue.now('me')).toBe(5_000);
  expect(asked).toHaveLength(8);
  await vi.advanceTimersByTimeAsync(57_000);
  expect(asked).toHaveLength(8);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(asked).toHaveLength(10);
});

it('another try for the clock is not at the cost of the share', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  // 100 and 40 points of 142, and the two for the clock.
  const { venue, asked } = client(142, ({ type }) => (type === 'exchangeStatus' ? null : []));
  await venue.for('me').together(100, async () => undefined);
  await venue.for('me').explorer({ type: 'userDetails', user });
  const clock = expect(venue.now('me')).rejects.toThrow('used up');
  await vi.advanceTimersByTimeAsync(10_000);
  await clock;
  expect(asked.filter((url) => url.endsWith('/info'))).toHaveLength(1);
});

it('after a restart the first minute counts as used up, because nobody knows what was asked before', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  const { venue, asked } = client(150, byType, true);
  const read = venue.for('me').info({ type: 'portfolio', user });
  await expect(venue.now('me')).rejects.toThrow('used up');
  await vi.advanceTimersByTimeAsync(59_000);
  expect(asked).toEqual([]);
  await vi.advanceTimersByTimeAsync(2_000);
  await read;
  expect(asked).toHaveLength(1);
});
