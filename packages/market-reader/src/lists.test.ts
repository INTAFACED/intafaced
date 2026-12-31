import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeFetch, listings } from './fake-exchange.testkit.js';
import { MarketReader, type KeptCandles, type RealCandle } from './index.js';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 27, 10);
const DAYS = 372;
const FROM = NOW - (NOW % DAY_MS) - (DAYS - 1) * DAY_MS;
/** What the practice exchange asks with when it tells the past of a whole list. */
const LIST = { patienceMs: 300, goodForMs: 900_000 };

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const coins = (many: number, word = 'M') => Array.from({ length: many }, (_, i) => `${word}${i}`);
const barsOf = (coin: string): RealCandle[] =>
  Array.from({ length: DAYS }, (_, i) => {
    const px = 100 + Number(coin.slice(1)) + i;
    return { openMs: FROM + i * DAY_MS, open: `${px}.5`, high: `${px + 2}.25`, low: `${px - 1}.0`, close: `${px + 1}.125`, volume: '3.0' };
  });

/** A reader that holds `held`, at an exchange that answers after `answersMs`. */
function reading(held: readonly string[] = [], answersMs = 100) {
  const { fetch, calls } = fakeFetch((body) => {
    if (body.type !== 'candleSnapshot') return listings(body);
    const { coin, startTime, endTime } = body.req as { coin: string; startTime: number; endTime: number };
    return barsOf(coin)
      .filter((row) => row.openMs >= startTime && row.openMs <= endTime)
      .map((row) => ({ t: row.openMs, o: row.open, h: row.high, l: row.low, c: row.close, v: row.volume }));
  });
  let onTheWay: { readonly atMs: number; readonly arrives: () => void }[] = [];
  setInterval(() => {
    for (const { atMs, arrives } of onTheWay) if (atMs <= Date.now()) arrives();
    onTheWay = onTheWay.filter(({ atMs }) => atMs > Date.now());
  }, 50);
  const kept: KeptCandles = {
    load: (coin) => (held.includes(coin) ? [{ coin, interval: '1d', fromMs: FROM, wholeToMs: NOW, rows: barsOf(coin) }] : []),
    save() {},
  };
  const reader = new MarketReader({
    fetch: (...asked) => {
      const answer = fetch(...asked);
      return new Promise((take) => onTheWay.push({ atMs: Date.now() + answersMs, arrives: () => take(answer) }));
    },
    kept,
    warn: () => {},
    events: { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} },
  });
  const chart = (coin: string) => ({ coin, interval: '1d', startMs: FROM, endMs: Date.now(), turn: 'person' as const });
  /** What is here of these markets, and how long the answer took. */
  const list = async (names: readonly string[]) => {
    const askedMs = Date.now();
    const got = new Map<string, readonly RealCandle[]>();
    const whole = new Set<number>();
    const all = Promise.allSettled(
      names.map(async (coin) => {
        const { rows, wholeToMs } = await reader.candlesSoFar({ ...chart(coin), ...LIST });
        got.set(coin, rows);
        whole.add(wholeToMs);
      }),
    ).then(() => Date.now() - askedMs);
    await vi.advanceTimersByTimeAsync(300);
    return { got, whole: [...whole], tookMs: await Promise.race([all, 'longer']) };
  };
  const asked = () => calls.map(({ body }) => (body.req as { coin: string }).coin);
  return { reader, chart, list, asked };
}
const expected = (names: readonly string[]) => new Map(names.map((coin) => [coin, barsOf(coin)]));

// Catches: a list that waits although all of it is here, or that says it is whole up to another moment than it is.
it('a list of which everything is kept comes at once, each market with its own candles', async () => {
  const { reader, list, asked } = reading(coins(40));
  expect(await list(coins(40))).toEqual({ got: expected(coins(40)), whole: [NOW], tookMs: 0 });
  expect(asked()).toEqual([]);
  reader.close();
});

// Catches: Home and the desk standing still for 0.3 seconds again and again because of a market whose read stands in the line for minutes.
it('a market that stands in a full line holds up nobody, and its read goes on', async () => {
  const { reader, chart, list, asked } = reading(coins(30));
  for (const coin of coins(25, 'X')) void reader.candles(chart(coin)).catch(() => {});
  await vi.advanceTimersByTimeAsync(500);
  const { got, tookMs } = await list(coins(40));
  expect(tookMs).toBe(0);
  expect(got).toEqual(expected(coins(30)));
  await vi.advanceTimersByTimeAsync(12_000);
  expect(asked().slice(-2)).toEqual(['M30', 'M31']);
  reader.close();
});

// Catches: the same for a market of which old candles are held: it would wait for its newest ones, which stand in the line.
it('what is held of a market that stood still for long comes at once too, and says how old it is', async () => {
  const { reader, chart, list } = reading(coins(1));
  vi.setSystemTime(NOW + 3_600_000);
  for (const coin of coins(25, 'X')) void reader.candles(chart(coin)).catch(() => {});
  await vi.advanceTimersByTimeAsync(500);
  expect(await list(coins(1))).toEqual({ got: expected(coins(1)), whole: [NOW], tookMs: 0 });
  // a chart that somebody opens waits for its newest minutes as ever
  const looked = vi.fn();
  void reader.candlesSoFar({ ...chart('M0'), patienceMs: 700 }).then(looked);
  await vi.advanceTimersByTimeAsync(699);
  expect(looked).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(looked).toHaveBeenCalledTimes(1);
  reader.close();
});

// Catches: a list that leaves out a market whose candles were a tenth of a second away.
it('a read that has already gone out is waited for', async () => {
  const { reader, chart, list } = reading(coins(30), 150);
  void reader.candles(chart('M30'));
  await vi.advanceTimersByTimeAsync(50);
  expect(await list(coins(31))).toEqual({ got: expected(coins(31)), whole: [NOW, NOW + 50], tookMs: 100 });
  reader.close();
});

// Catches: the first list after a start coming empty although the line had room for more than half of it.
it('with nothing kept a list has every market the line had room for', async () => {
  const { reader, list, asked } = reading();
  const { got, tookMs } = await list(coins(40));
  // each weighs 27, and the line starts to pace them at 600
  expect(asked()).toEqual(coins(23));
  expect(got).toEqual(expected(coins(23)));
  expect(tookMs).toBe(100);
  reader.close();
});

// Catches: a list that is answered at once but forgets what it lacked, or asks the exchange for it in another order, so that it is whole later.
it('asked again every five seconds it is whole as soon as one that waits, with the same questions in the same order', async () => {
  const names = coins(175);
  const pages = Array.from({ length: 5 }, (_, i) => names.slice(i * 40, (i + 1) * 40));
  const until = async (waits: boolean) => {
    vi.setSystemTime(NOW);
    const { reader, chart, list, asked } = reading();
    const seen = new Set<string>();
    let rounds = 0;
    while (seen.size < names.length && rounds < 400) {
      rounds += 1;
      // not at a whole five seconds: there a new question and the end of a minute would meet
      for (const page of pages) {
        // whoever waits asks for the whole chart of what isn't held yet, as every list did before
        const lacks = waits ? page.filter((coin) => !seen.has(coin)) : [];
        for (const coin of lacks)
          void reader.candles(chart(coin)).then(
            () => seen.add(coin),
            () => {},
          );
        for (const coin of (await list(page.filter((coin) => !lacks.includes(coin)))).got.keys()) seen.add(coin);
      }
      await vi.advanceTimersByTimeAsync(3_457);
    }
    reader.close();
    return { rounds, asked: asked(), seen: seen.size };
  };
  const [waited, atOnce] = [await until(true), await until(false)];
  expect(atOnce.seen).toBe(175);
  expect(new Set(atOnce.asked).size).toBe(175);
  expect(atOnce.asked).toEqual(waited.asked.slice(0, atOnce.asked.length));
  expect(atOnce.rounds).toBeLessThanOrEqual(waited.rounds);
});
