import { expect, test } from 'vitest';
import { recentReplay, rememberReplay } from './recent';

const A = '0x' + 'a1'.repeat(20);

// Catches: Home naming one trade's window, or one from a search that covered part of the account, "the ten minutes that cost the most", and one window's amount standing beside another window's date.
test('only a whole search is remembered as the costliest ten minutes, and an amount stays with its own window', () => {
  rememberReplay(A, { tradeScoped: true }, { startMs: 1, endMs: 2 });
  rememberReplay(A, { partialSearch: true }, { startMs: 1, endMs: 2 });
  expect(recentReplay(A)).toBeNull();

  rememberReplay(A, {}, { startMs: 10, endMs: 20, traderChangeBeforeFunding: '-5.25' });
  rememberReplay(A, {}, { startMs: 10, endMs: 20 });
  expect(recentReplay(A)?.traderChangeBeforeFunding).toBe('-5.25');
  rememberReplay(A, {}, { startMs: 30, endMs: 40 });
  expect(recentReplay(A)).toEqual({ startMs: 30, endMs: 40 });
});
