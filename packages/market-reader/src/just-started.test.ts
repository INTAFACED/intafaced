import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, ctx, fakeFetch, listings, type Answers } from './fake-exchange.testkit.js';
import { MarketReader } from './index.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 27, 4);
const STEP = 15 * MINUTE;
const COINS = Array.from({ length: 60 }, (_, i) => `COIN${i}`);
/** What ten people who had a chart open ask for again. */
const OPEN = COINS.slice(0, 10);

const bar = (t: number, i: string) => ({ t, T: t + STEP - 1, s: '', i, o: '1.0', c: '1.0', h: '1.0', l: '1.0', v: '1.0', n: 1 });
const answers: Answers = (body) => {
  if (body.type === 'perpDexs') return [null, { name: 'xyz', fullName: 'XYZ', deployer: '0x1' }];
  if (body.type === 'metaAndAssetCtxs' && body.dex === 'xyz') return listings(body);
  if (body.type === 'metaAndAssetCtxs')
    return [
      { universe: COINS.map((name) => ({ name, szDecimals: 1, maxLeverage: 20, marginTableId: 20 })), marginTables: [] },
      COINS.map((_, i) => ctx('1.0', { dayNtlVlm: `${1_000 - i}.0` })),
    ];
  if (body.type !== 'candleSnapshot') return undefined;
  const { interval, startTime, endTime } = body.req as { interval: string; startTime: number; endTime: number };
  const step = { '1m': MINUTE, '15m': STEP }[interval] ?? 86_400_000;
  const first = Math.ceil(startTime / step) * step;
  return Array.from({ length: Math.min(5_000, Math.max(0, Math.floor((endTime - first) / step) + 1)) }, (_, i) =>
    bar(first + i * step, interval),
  );
};

async function justStarted() {
  const sockets: FakeSocket[] = [];
  const { fetch } = fakeFetch(answers);
  const nothing = () => {};
  const reader = new MarketReader({
    dexs: ['xyz'],
    // the exchange takes a fifth of a second for an answer
    fetch: async (url, init) => {
      const answer = await fetch(url, init);
      await new Promise((ready) => setTimeout(ready, 200));
      return answer;
    },
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    warn: nothing,
    events: { onBook: nothing, onTrades: nothing, onPrices: nothing, onAway: nothing },
  });
  reader.watch(COINS);
  await vi.advanceTimersByTimeAsync(1_000);
  sockets.at(-1)!.open();
  return reader;
}

const lastBars = (count: number) => ({ interval: '15m', startMs: (Math.floor(Date.now() / STEP) + 1 - count) * STEP, endMs: Date.now() });

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => vi.useRealTimers());

const draw = (reader: MarketReader, coins: readonly string[], count: number) =>
  coins.map((coin) =>
    reader.candles({ coin, ...lastBars(count), turn: 'person' }).then(
      (rows) => rows.length,
      (error: Error) => error.message,
    ),
  );

// Catches: "the candles are late" for three or four of the first ten charts after every update of the beta (27 Dec 2026). What nobody waits for had
// taken two thirds of what goes out at once, so the charts went out one by one, five seconds apart, longer than anybody waits for one.
describe('right after a start', () => {
  it.each([1_000, 3_000, 10_000, 30_000])('ten charts asked for %i ms after it all come', async (afterMs) => {
    const reader = await justStarted();
    await vi.advanceTimersByTimeAsync(afterMs);
    const got = draw(reader, COINS.slice(0, 10), 500);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await Promise.all(got)).toEqual(Array(10).fill(500));
    reader.close();
  });

  it('two people who open ten each have all twenty, and what nobody waits for still goes on', async () => {
    const reader = await justStarted();
    await vi.advanceTimersByTimeAsync(2_000);
    const one = draw(reader, COINS.slice(0, 10), 240);
    await vi.advanceTimersByTimeAsync(2_000);
    const other = draw(reader, COINS.slice(10, 20), 240);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await Promise.all([...one, ...other])).toEqual(Array(20).fill(240));
    expect(reader.line().later.weight).toBeGreaterThan(100);
    reader.close();
  });
});
