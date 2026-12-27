// Catches: prices that are asked for twice while a page opens, an old answer that comes again when the app asks for new prices, and an error in their place.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askPricesEarly, takeEarlyPrices } from './early-prices';

const TICKERS = '/api/v1/venue/tickers';
const page = globalThis as { window?: unknown };
let answers: () => Promise<Response>;
const asked: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    return answers();
  });
  answers = () => Promise.resolve(new Response('{"value":1}'));
  asked.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (page as Record<string, unknown>).__ifcPrices;
});
const opens = (): unknown => new Function(askPricesEarly)();

it('asks for both lists with the page, and both readers of the app get the one answer', async () => {
  opens();
  expect(asked).toEqual([TICKERS, '/api/v1/venue/market-states']);
  vi.advanceTimersByTime(900);
  const [one, two] = [await takeEarlyPrices(TICKERS), await takeEarlyPrices(TICKERS)];
  expect([await one!.text(), await two!.text()]).toEqual(['{"value":1}', '{"value":1}']);
  // The next round of prices is a new question.
  vi.advanceTimersByTime(1_000);
  expect(takeEarlyPrices(TICKERS)).toBeUndefined();
  expect(takeEarlyPrices('/api/v1/venue/market-states')).toBeDefined();
});

it('knows nothing of any other question, and nothing where the page asked nothing', () => {
  expect(takeEarlyPrices(TICKERS)).toBeUndefined();
  opens();
  expect(takeEarlyPrices(`${TICKERS}?owner=0x1`)).toBeUndefined();
});

it('is no answer when files took so long that its prices would be old', () => {
  opens();
  vi.advanceTimersByTime(5_000);
  expect(takeEarlyPrices(TICKERS)).toBeUndefined();
});

it.each([
  ['a refusal', () => Promise.resolve(new Response('{}', { status: 503 }))],
  ['a line that broke', () => Promise.reject(new TypeError('Failed to fetch'))],
])('lets the app ask for itself after %s', async (_, how) => {
  answers = how;
  opens();
  await expect(takeEarlyPrices(TICKERS)).resolves.toBeNull();
});
