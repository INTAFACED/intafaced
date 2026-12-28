import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MarketReader, type RealCandle } from '@intafaced/market-reader';
import { world } from './practice.testkit.js';

const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 11, 27, 10, 10);
const HOURS = 24;
const FROM = NOW - (NOW % HOUR_MS) - (HOURS - 1) * HOUR_MS;

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const coins = (many: number, word = 'M') => Array.from({ length: many }, (_, i) => `${word}${i}`);
const barsOf = (coin: string): RealCandle[] =>
  Array.from({ length: HOURS }, (_, i) => {
    const px = 100 + Number(coin.slice(1)) + i;
    return { openMs: FROM + i * HOUR_MS, open: `${px}.5`, high: `${px + 2}.25`, low: `${px - 1}.5`, close: `${px + 1}.125`, volume: '3.0' };
  });

// Catches: Home and the desk standing still for 0.3 seconds, again and again, because one of forty markets waits in the line to the real exchange.
it('tells the past of all markets that are here at once when the others stand in a full line', async () => {
  const reader = new MarketReader({
    fetch: () => new Promise(() => undefined),
    kept: {
      load: (coin) => (coins(30).includes(coin) ? [{ coin, interval: '1h', fromMs: FROM, wholeToMs: NOW, rows: barsOf(coin) }] : []),
      save() {},
    },
    warn: () => {},
    events: { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} },
  });
  const w = world({
    now: new Date(NOW).toISOString(),
    history: { candlesSoFar: (want) => reader.candlesSoFar(want) },
  });
  w.venue.list(
    coins(40).map((coin) => ({
      coin,
      dex: null,
      szDecimals: 2,
      maxLeverage: 10,
      onlyIsolated: false,
      marginTiers: [{ from: '0', maxLeverage: 10 }],
    })),
  );
  for (const coin of coins(60, 'X'))
    void reader.candles({ coin, interval: '1h', startMs: FROM, endMs: NOW, turn: 'person' }).catch(() => {});
  await vi.advanceTimersByTimeAsync(0);

  const told = vi.fn();
  void w.venue
    .pastPrices(
      coins(40).map((coin) => `${coin}-PERP`),
      '1h',
      HOURS,
    )
    .then(told);
  await vi.advanceTimersByTimeAsync(19);
  expect(told).toHaveBeenCalledTimes(1);
  const { value, reportedAt } = told.mock.calls[0]![0];
  expect(reportedAt ?? new Date(NOW)).toEqual(new Date(NOW));
  const text = (coin: string, of: 'open' | 'high' | 'low' | 'close') =>
    barsOf(coin)
      .map((bar) => bar[of])
      .join(' ');
  expect(value).toEqual(
    coins(30).map((coin) => ({
      symbol: `${coin}-PERP`,
      openAt: new Date(FROM),
      at: Array.from({ length: HOURS }, (_, i) => i).join(' '),
      open: text(coin, 'open'),
      high: text(coin, 'high'),
      low: text(coin, 'low'),
      close: text(coin, 'close'),
    })),
  );
  reader.close();
  w.close();
});
