import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeFetch, type Answers } from './fake-exchange.testkit.js';
import { MarketReader } from './index.js';

const MINUTE = 60_000;
const START = 1_797_962_400_000;
const events = { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} };

const market: Answers = (body) => {
  const req = (body.req ?? body) as { startTime: number; endTime: number };
  const step = body.type === 'candleSnapshot' ? MINUTE : 60 * MINUTE;
  const rows = [];
  for (let t = Math.ceil(req.startTime / step) * step; t <= req.endTime && rows.length < 500; t += step) {
    const at = String(Date.now());
    rows.push(
      body.type === 'candleSnapshot'
        ? { t, o: '1.0', h: '2.0', l: '0.5', c: at, v: '3.0', n: 1 }
        : { time: t, fundingRate: '0.0000125', premium: null },
    );
  }
  return rows;
};

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => vi.useRealTimers());

it('candles: people who open one chart share one read, and later only the newest bars are read again', async () => {
  const { fetch, calls } = fakeFetch(market);
  const reader = new MarketReader({ events, fetch });
  const chart = () => reader.candles({ coin: 'BTC', interval: '1m', startMs: START - 100 * MINUTE, endMs: Date.now() });
  const [one, two] = await Promise.all([chart(), chart()]);
  expect(calls).toHaveLength(1);
  expect(one).toHaveLength(101);
  expect(two).toEqual(one);
  expect(one[0]).toEqual({ openMs: START - 100 * MINUTE, open: '1.0', high: '2.0', low: '0.5', close: String(START), volume: '3.0' });

  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  const later = await chart();
  expect(later).toHaveLength(106);
  expect(later.map((bar) => bar.openMs)).toEqual(Array.from({ length: 106 }, (_, i) => START + (i - 100) * MINUTE));
  expect(later.at(-6)?.close).toBe(String(Date.now()));
  expect(calls[1]?.body.req).toMatchObject({ startTime: START - 2 * MINUTE });

  await reader.candles({ coin: 'BTC', interval: '1m', startMs: START - 50 * MINUTE, endMs: START - 10 * MINUTE });
  expect(calls).toHaveLength(2);
  const older = await reader.candles({ coin: 'BTC', interval: '1m', startMs: START - 110 * MINUTE, endMs: START - 95 * MINUTE });
  expect(older).toHaveLength(16);
  expect(calls[2]?.body.req).toMatchObject({ startTime: START - 110 * MINUTE, endTime: START - 100 * MINUTE });
});

it('reads stay below the weight the exchange allows, and a failed read is not remembered as empty', async () => {
  const { fetch, calls } = fakeFetch(market);
  const reader = new MarketReader({ events, fetch });
  const asked = Promise.allSettled(
    Array.from({ length: 60 }, (_, i) => reader.candles({ coin: `C${i}`, interval: '1m', startMs: START - MINUTE, endMs: START })),
  );
  await vi.advanceTimersByTimeAsync(0);
  const answers = await asked;
  // Each read weighs 21, and charts may spend 800 of the exchange's 1,200 a minute.
  expect(calls).toHaveLength(38);
  expect(answers.filter((a) => a.status === 'rejected').map((a) => a.reason.code)).toEqual(Array.from({ length: 22 }, () => 'busy'));
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await reader.candles({ coin: 'C59', interval: '1m', startMs: START - MINUTE, endMs: START })).toHaveLength(2);
});

it('when the exchange asks it to wait, it waits and asks once more', async () => {
  const { fetch, calls } = fakeFetch(market);
  let refusals = 1;
  const reader = new MarketReader({
    events,
    fetch: async (url, init) => {
      const answer = await fetch(url, init);
      return refusals-- > 0 ? { ok: false, status: 429, text: async () => '' } : answer;
    },
  });
  const chart = () => reader.candles({ coin: 'BTC', interval: '1m', startMs: START - MINUTE, endMs: START });
  const asked = chart();
  await vi.advanceTimersByTimeAsync(9_000);
  expect(calls).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await asked).toHaveLength(2);
  refusals = 2;
  const refused = expect(reader.candles({ coin: 'ETH', interval: '1m', startMs: 0, endMs: 1 })).rejects.toMatchObject({ code: 'busy' });
  await vi.advanceTimersByTimeAsync(10_000);
  await refused;
  expect(calls).toHaveLength(4);
});

it('funding history: follows the pages to the end', async () => {
  const { fetch, calls } = fakeFetch(market);
  const reader = new MarketReader({ events, fetch });
  const rows = await reader.fundingHistory({ coin: 'BTC', startMs: START - 700 * 60 * MINUTE });
  expect(rows).toHaveLength(701);
  expect(rows[0]).toEqual({ timeMs: START - 700 * 60 * MINUTE, rate: '0.0000125', premium: null });
  expect(calls).toHaveLength(2);
});
