// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PublicAccountEvents, PublicBook, PublicPrice } from '@intafaced/account-reader';
import type { Came } from '../night';
import { Exchange as Account, NOW } from '../night/storm.testkit';
import { parse } from '../night/sums';
import { Exchange } from './exchange';
import { follow } from './live';

const MINUTE = 60_000;
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** The page's own way to the exchange, with a line nobody answers on. */
const live = (): Exchange =>
  new Exchange({ connect: () => ({ send() {}, close() {}, onopen: null, onmessage: null, onclose: null }), clock: () => Date.now() });

test('from a trade until everything is read again the page has no account to judge, and each price comes through', async () => {
  const exchange = live();
  let tell!: PublicAccountEvents;
  let come!: (price: PublicPrice) => void;
  vi.spyOn(exchange.reader, 'follow').mockImplementation((_, events) => {
    tell = events;
    return () => {};
  });
  vi.spyOn(exchange.reader, 'followPrice').mockImplementation((_, onPrice) => {
    come = onPrice;
    return () => {};
  });
  vi.spyOn(exchange, 'knows').mockReturnValue(true);
  vi.spyOn(exchange, 'book').mockReturnValue({ coin: 'BTC', atMs: NOW, bids: [], asks: [] });
  const source = follow(exchange, 'somebody');
  const heard: (Came | undefined)[] = [];
  source.onNews((came) => heard.push(came));
  const account = new Account('one for all');
  account.held = [{ id: 'BTC', size: 1, mark: 50_000, entry: 50_000, leverage: 10, shared: true, own: 0, funding: 0, book: [] }];
  account.cash = { USDC: 10_000 };
  const before = account.account();
  tell.onAccount(before);
  const mark = parse('50000');
  come({ coin: 'BTC', mark, oracle: mark, funding: 0n, dayBefore: null, atMs: NOW });
  expect(heard.at(-1)).toEqual({ market: 'BTC', mark });
  expect(source.read()).toMatchObject({ account: before });

  tell.onAway('changed');
  expect(source.read()).toBe('reading again');
  account.held[0]!.size = 2;
  const traded = account.account();
  const after4 = { ...traded, terms: { ...traded.terms, dollars: null } };
  tell.onAccount(after4);
  expect(source.read()).toBe('reading again');
  await after(4_900);
  expect(source.read()).toBe('reading again');
  await after(200);
  expect(source.read()).toMatchObject({ account: after4 });
  tell.onAccount(traded);
  expect(source.read()).toMatchObject({ account: traded });
  tell.onAway('no connection');
  expect(source.read()).toBe('no connection');
  source.close();
  exchange.reader.close();
});

test('a position that is opened again waits for a price of its own time', () => {
  const exchange = live();
  let tell!: PublicAccountEvents;
  let come!: (price: PublicPrice) => void;
  vi.spyOn(exchange.reader, 'follow').mockImplementation((_, events) => {
    tell = events;
    return () => {};
  });
  vi.spyOn(exchange.reader, 'followPrice').mockImplementation((_, onPrice) => {
    come = onPrice;
    return () => {};
  });
  const source = follow(exchange, 'somebody');
  const account = new Account('one for all');
  const held = [{ id: 'BTC', size: 1, mark: 50_000, entry: 50_000, leverage: 10, shared: true, own: 0, funding: 0, book: [] }];
  const see = (now: typeof held): number | null | undefined => {
    account.held = now;
    tell.onAccount(account.account());
    const reading = source.read();
    return typeof reading === 'string' ? undefined : reading.pricedAt('BTC');
  };
  vi.spyOn(exchange, 'knows').mockReturnValue(true);
  vi.spyOn(exchange, 'book').mockReturnValue({ coin: 'BTC', atMs: NOW, bids: [], asks: [] });
  const mark = parse('50000');
  see(held);
  come({ coin: 'BTC', mark, oracle: mark, funding: 0n, dayBefore: null, atMs: NOW });
  expect(see(held)).toBe(NOW);
  see([]);
  expect(see(held)).toBeUndefined();
  source.close();
  exchange.reader.close();
});

test('order books are read again every five minutes, one market at a time, and one that is too old is none', async () => {
  const exchange = live();
  const asked: string[] = [];
  let answer = (): void => {};
  vi.spyOn(exchange.reader, 'book').mockImplementation((coin) => {
    asked.push(coin);
    return new Promise<PublicBook>((done) => {
      const others = answer;
      answer = () => {
        others();
        done({ coin, atMs: NOW, bids: [], asks: [] });
      };
    });
  });
  let mark = parse('50000');
  const look = (): boolean[] => ['BTC', 'ETH'].map((id) => exchange.book(id, mark) !== null);
  look();
  answer();
  await after(0);
  expect(look()).toEqual([true, true]);
  await after(5 * MINUTE);
  look();
  expect(look()).toEqual([true, true]);
  expect(asked).toEqual(['BTC', 'ETH', 'BTC']);
  answer();
  await after(0);
  look();
  expect(asked).toEqual(['BTC', 'ETH', 'BTC', 'ETH']);
  answer();
  await after(0);
  look();
  // The price leaves the books behind.
  await after(MINUTE);
  mark = parse('50400');
  look();
  expect(asked).toHaveLength(4);
  mark = parse('50600');
  look();
  answer();
  await after(0);
  look();
  expect(asked.slice(4)).toEqual(['BTC', 'ETH']);
  // That one is never answered.
  await after(12 * MINUTE);
  expect(look()).toEqual([false, false]);
  exchange.reader.close();
});
