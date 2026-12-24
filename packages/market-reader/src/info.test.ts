import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReaderFetch } from './door.js';
import { InfoLine } from './info.js';

beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 24) }));
afterEach(() => vi.useRealTimers());

// Catches: many people copying a public account at once, and nobody's chart loading for the rest of that minute.
it('copies of public accounts take a third of what may be asked at most, and a chart never waits behind them', async () => {
  const fetchImpl: ReaderFetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '[]' });
  const line = new InfoLine(fetchImpl, Date.now);
  let let_in = 0;
  for (let i = 0; i < 100; i += 1) void line.room(20, 'person').then(() => (let_in += 1));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(let_in).toBe(20);
  const chart = vi.fn();
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(chart);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(chart).toHaveBeenCalledTimes(1);

  // The exchange said "too often" to the other reader: nobody at this address asks until that is over.
  line.held(10_000);
  const after = vi.fn();
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'first').answer.then(after);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(after).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(after).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(let_in).toBe(100);
  line.close();
});
