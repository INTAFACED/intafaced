// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PublicCandle } from '@intafaced/account-reader';
import { openNight, type Night, type NoReading, type Reading } from './index';
import { HOUR, parse } from './sums';
import { Exchange, NOW } from './storm.testkit';

let account: Exchange;
let night: Night;
/** Nothing new comes in any more: the last reading stays, and only the clock goes on. */
let last: Reading | null;
/** Why nothing can be read. */
let lost: NoReading | null;
let hours: readonly PublicCandle[] | null;
let news: () => void;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  account = new Exchange('person');
  account.held = [
    {
      id: 'BTC',
      size: 1,
      mark: 50_000,
      entry: 50_000,
      leverage: 10,
      shared: true,
      own: 0,
      funding: 0,
      book: [[49_999, 100]],
    },
  ];
  account.cash = { '': 10_000 };
  last = null;
  lost = null;
  hours = [];
  night = openNight({
    read() {
      if (lost !== null) return lost;
      const now = account.reading(Date.now());
      return last === null ? now : { ...last, look: now.look };
    },
    hours: () => hours,
    onNews(ear) {
      news = ear;
      return () => {};
    },
  });
});
afterEach(() => {
  night.close();
  vi.useRealTimers();
});

const after = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms);
const stopped = (): void => {
  account.stops = [{ id: 'BTC', at: 49_000, size: 1, whole: true, worst: 44_100, type: 'market', time: 1, target: null }];
};

test('a yes never outlives what it was read from', async () => {
  expect(night.read().answer?.is).toBe('not yet');
  stopped();
  await after();
  expect(night.read().answer?.is).toBe('go');
  last = account.reading(Date.now());
  await after(50_000);
  expect(night.read().answer?.is).toBe('go');
  await after(15_000);
  expect(night.read().answer?.is).toBe('cant tell');
  lost = 'unreadable';
  await after();
  expect(night.read().answer?.is).toBe('cant tell');
});

test('a lost line takes the yes back at once, and gives it back once the account is read again', async () => {
  stopped();
  await after();
  lost = 'no connection';
  news();
  await after(100);
  expect(night.read().answer).toMatchObject({ is: 'cant tell', rows: [{ market: 'BTC' }] });
  lost = null;
  await after();
  expect(night.read().answer?.is).toBe('go');
});

/** The last hour before "back at 07:00": it lies in the night in every time zone this may run in. */
const justBeforeBack = (atMs: number) => new Date(atMs).getHours() === 6;

test('money that comes in lets the past nights be worked out again', async () => {
  const flat = parse('50000');
  const first = Math.floor(NOW / HOUR) * HOUR - 48 * HOUR;
  hours = Array.from({ length: 48 }, (_, i) => ({
    openMs: first + i * HOUR,
    open: flat,
    high: flat,
    low: justBeforeBack(first + i * HOUR) ? parse('37500') : flat,
    close: flat,
  }));
  await after(3_000);
  expect(night.read().nights?.forced).toBe(2);
  account.cash = { '': 30_000 };
  await after(10_000);
  expect(night.read().nights?.forced).toBe(0);
});

test('sub-accounts are a doubt until the person says that they know them', async () => {
  stopped();
  account.cash = { '': 18_000 };
  const { account: seen, ...rest } = account.reading(NOW);
  last = { ...rest, account: { ...seen, terms: { ...seen.terms, subAccountsInUse: 1 } } };
  await after();
  expect(night.read().answer).toMatchObject({ is: 'cant tell', doubts: [{ what: 'other account' }] });
  night.know();
  expect(night.read().answer?.is).toBe('go');
});

// Catches: nights counted without a coin whose past prices are still on their way.
test('while past prices are on their way it counts no night, and counts them once they are here', async () => {
  hours = null;
  account.held.push({ ...account.held[0]!, id: 'ETH', size: 1, mark: 2_000, entry: 2_000, book: [[2_000, 100]] });
  await after(3_000);
  expect(night.read().answer?.is).toBe('not yet');
  expect(night.read().nights).toMatchObject({ nights: [], reading: ['BTC', 'ETH'], read: { have: 0, of: 2 } });

  const flat = parse('50000');
  const first = Math.floor(NOW / HOUR) * HOUR - 48 * HOUR;
  hours = Array.from({ length: 48 }, (_, i) => ({ openMs: first + i * HOUR, open: flat, high: flat, low: flat, close: flat }));
  await after(3_000);
  expect(night.read().nights).toMatchObject({ reading: [], read: { have: 2, of: 2 } });
  expect(night.read().nights!.nights.length).toBeGreaterThan(0);
});
