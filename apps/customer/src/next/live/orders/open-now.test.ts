import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, Preview } from '../../plug';
import type { OrdersDeps } from './engine';
import { exchange, OWNER } from './exchange.testkit';

// A short was opened in one tab. The other had looked at that coin before, and said "You have nothing open in SOL" for nine seconds. TEST figures throughout.
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T00:00:00.000Z') });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  };
});
const SOL = 'SOL-PERP';
const close: Draft = { do: 'close', market: SOL, share: '1', kind: 'market' };
const words = (one: Preview) => one.problems.map((problem) => problem.words);
const settle = (ms = 50) => vi.advanceTimersByTimeAsync(ms);
const CHECKING = ['Checking what is open in SOL.'];

/** This tab, whose exchange can answer late or not at all, and the page it is in: it can be out of sight and come back. */
function page(over: Partial<OrdersDeps> = {}) {
  const x = exchange();
  const asks = { late: 0, silent: false, positions: 0 };
  const from = x.asked.venue as Record<string, (...asked: unknown[]) => Promise<unknown>>;
  const venue = new Proxy(from, {
    get: (all, name: string) =>
      !['positions', 'openOrders', 'entryExits'].includes(name)
        ? all[name]
        : async (...asked: unknown[]) => {
            if (name === 'positions') asks.positions += 1;
            const answer = await all[name]!(...asked);
            // What our service adds to a review comes much later than what is open.
            // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the clock is a pretend one here, and this is the exchange's late answer
            await new Promise((go) => setTimeout(go, name === 'entryExits' ? asks.late * 5 : asks.late));
            return asks.silent ? { ok: false, reason: 'unreachable', message: 'no answer' } : answer;
          },
  });
  let since = 0;
  let hear: () => void = () => undefined;
  const tab = x.tab({
    venue: () => venue as never,
    speaks: (at) => at >= since && Date.now() - at < 10_000,
    onLookAgain: (one) => ((hear = one), () => undefined),
    ...over,
  });
  const stop = tab.start();
  return {
    x,
    asks,
    tab,
    stop,
    comesBack() {
      since = Date.now();
      hear();
    },
  };
}
/** Somewhere else, as the same person. */
const opens = (x: ReturnType<typeof exchange>, side: 'buy' | 'sell' = 'sell') =>
  x.place({ symbol: SOL, side, type: 'market', price: side === 'sell' ? '90' : '110', amount: '1.2', timeInForce: 'IOC' });

it('says that it is checking, asks at once and never denies a trade that was opened while nobody looked', async () => {
  const { x, asks, tab, stop, comesBack } = page();
  tab.preview(close);
  await settle();
  expect(words(tab.preview(close))).toEqual(['You have nothing open in SOL.']);

  await settle(60_000);
  opens(x);
  asks.late = 400;
  const before = asks.positions;
  comesBack();
  const first = tab.preview(close);
  expect(words(first)).toEqual(CHECKING);
  expect(first.problems[0]).toMatchObject({ weight: 'stops', reading: true });
  expect(asks.positions).toBe(before + 1);

  await settle(399);
  expect(words(tab.preview(close))).toEqual(CHECKING);
  // as soon as the exchange answered, and not only once everything a review needs is there
  await settle(2);
  expect(words(tab.preview(close))).toEqual([]);
  expect(tab.preview(close).size).toBe('1.2');
  stop();
});

it('does the same without a sign that the page came back, once what it read is old', async () => {
  const { x, tab, stop } = page();
  tab.preview(close);
  await settle(30_000);
  opens(x);
  expect(words(tab.preview(close))).toEqual(CHECKING);
  await settle();
  expect(words(tab.preview(close))).toEqual([]);
  stop();
});

it('takes what the account itself was told, when that is newer than its own look', async () => {
  let whole: ReturnType<NonNullable<OrdersDeps['whole']>> = null;
  const { x, asks, tab, stop, comesBack } = page({ whole: () => whole });
  tab.preview(close);
  await settle(60_000);
  opens(x);
  const [held, rests] = await Promise.all([(x.asked.venue as never as VenueLike).positions(OWNER), Promise.resolve([])]);
  asks.late = 3_000;
  comesBack();
  whole = { positions: [], orders: [], listed: null, at: null };
  expect(words(tab.preview(close))).toEqual(CHECKING);
  whole = { positions: held.data.value, orders: rests, listed: null, at: Date.now() };
  expect(words(tab.preview(close))).toEqual([]);
  expect(tab.preview(close).size).toBe('1.2');
  stop();
});
interface VenueLike {
  positions(owner: string): Promise<{ data: { value: never[] } }>;
}

it('does not offer a trade for closing that was closed elsewhere, before it was looked at again', async () => {
  const { x, asks, tab, stop, comesBack } = page();
  opens(x);
  tab.preview(close);
  await settle();
  expect(words(tab.preview(close))).toEqual([]);

  await settle(60_000);
  x.place({ symbol: SOL, side: 'buy', type: 'market', price: '110', amount: '1.2', timeInForce: 'IOC', reduceOnly: true });
  asks.late = 300;
  comesBack();
  expect(words(tab.preview(close))).toEqual(CHECKING);
  await settle(301);
  expect(words(tab.preview(close))).toEqual(['You have nothing open in SOL.']);
  stop();
});

it('an exchange that does not answer denies nothing, and does not stand in the way of a close', async () => {
  const { x, asks, tab, stop, comesBack } = page();
  tab.preview(close);
  await settle();
  asks.silent = true;
  comesBack();
  tab.preview(close);
  await settle();
  expect(words(tab.preview(close))).toEqual(["Your account can't be read right now."]);

  asks.silent = false;
  opens(x);
  await settle(8_000);
  tab.preview(close);
  await settle();
  asks.silent = true;
  comesBack();
  tab.preview(close);
  await settle();
  const now = tab.preview(close);
  expect(now.problems).toEqual([
    { field: 'market', weight: 'warns', words: expect.stringMatching(/^Your account can't be read right now\. This is how it was at /) },
  ]);
  expect(now.size).toBe('1.2');
  stop();
});

it('asks no more often than before while somebody keeps typing, or for a whole list of markets', async () => {
  const { asks, tab, stop, comesBack } = page();
  for (let i = 0; i < 30; i += 1) {
    tab.preview(close);
    await settle(100);
  }
  expect(asks.positions).toBe(1);

  const all = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'SOL-USDC'].map((market): Draft => ({ ...close, market }) as Draft);
  for (const one of all) tab.preview(one);
  await settle(60_000);
  asks.late = 1_000;
  comesBack();
  const before = asks.positions;
  for (let i = 0; i < 5; i += 1) for (const one of all) tab.preview(one);
  // they share one question about the account
  expect(asks.positions).toBe(before + 1);
  stop();
});
