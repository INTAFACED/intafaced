import { expect, it, vi } from 'vitest';
import { fakeFetch } from './fake-exchange.testkit.js';
import { MarketReader } from './index.js';

const HOUR = 3_600_000;
const events = { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} };
const bar = (t: number) => ({ t, T: t + HOUR - 1, s: 'BTC', i: '1h', o: '1.0', h: '3.0', l: '0.5', c: '2.0', v: '4.0', n: 1 });

it('reads a year of hours in the pieces the exchange gives, and refuses more than one piece at a time', async () => {
  const { fetch, calls } = fakeFetch((body) => (body.type === 'candleSnapshot' ? [bar(0), bar(HOUR)] : []));
  const reader = new MarketReader({ events, fetch });
  expect((await reader.pastCandles({ coin: 'BTC', interval: '1h', startMs: 0, endMs: 5_000 * HOUR - 1 })).map((r) => r.openMs)).toEqual([
    0,
    HOUR,
  ]);
  await expect(reader.pastCandles({ coin: 'BTC', interval: '1h', startMs: 0, endMs: 5_000 * HOUR })).rejects.toMatchObject({
    code: 'refused',
  });
  expect(calls).toHaveLength(1);
  reader.close();
});

it('a long past never holds up what somebody looks at now', async () => {
  const { fetch, calls } = fakeFetch((body) => (body.type === 'fundingHistory' ? [] : body.type === 'candleSnapshot' ? [] : undefined));
  const reader = new MarketReader({ events, fetch });
  // Each weighs 104, and as if people were here this turn has 300 a minute: the third one stays behind.
  const past = [0, 1, 2, 3, 4, 5].map((n) =>
    reader.pastCandles({ coin: 'BTC', interval: '1h', startMs: n * HOUR, endMs: (n + 5_000) * HOUR - 1 }).catch((e: Error) => e.name),
  );
  await vi.waitFor(() => expect(calls).toHaveLength(2), 5_000);
  await reader.candles({ coin: 'ETH', interval: '1h', startMs: 0, endMs: 200 * HOUR });
  const asked: unknown = calls.at(-1)?.body.req;
  expect(asked).toMatchObject({ coin: 'ETH' });
  expect(calls).toHaveLength(3);
  reader.close();
  expect((await Promise.all(past)).filter((r) => r === 'MarketReaderError')).toHaveLength(4);
});

// Catches: a strategy with money at stake that waits behind months of somebody's past, and decides when its candle is long over.
it('a strategy that has to decide now goes before everybody who reads the past', async () => {
  const { fetch, calls } = fakeFetch((body) => (body.type === 'candleSnapshot' ? [bar(0)] : []));
  const reader = new MarketReader({ events, fetch });
  const past = Array.from({ length: 12 }, (_, n) =>
    reader.pastCandles({ coin: 'BTC', interval: '1h', startMs: n * HOUR, endMs: (n + 5_000) * HOUR - 1 }).catch((e: Error) => e.name),
  );
  await vi.waitFor(() => expect(calls.length).toBeGreaterThan(1), 5_000);
  const before = calls.length;
  await reader.pastCandles({ coin: 'ETH', interval: '1m', startMs: 0, endMs: HOUR / 4 - 1, turn: 'first' });
  expect(calls).toHaveLength(before + 1);
  expect(calls.at(-1)?.body.req).toMatchObject({ coin: 'ETH' });
  reader.close();
  await Promise.all(past);
});

it('whoever goes away leaves the line', async () => {
  const { fetch, calls } = fakeFetch((body) => (body.type === 'fundingHistory' ? [] : undefined));
  const reader = new MarketReader({ events, fetch });
  const gone = new AbortController();
  gone.abort();
  await expect(reader.pastFunding({ coin: 'BTC', startMs: 0, endMs: HOUR, signal: gone.signal })).rejects.toMatchObject({
    code: 'aborted',
  });
  expect(calls).toEqual([]);
  expect(await reader.pastFunding({ coin: 'BTC', startMs: 0, endMs: HOUR })).toEqual({ rows: [], isFull: false });
  reader.close();
});
