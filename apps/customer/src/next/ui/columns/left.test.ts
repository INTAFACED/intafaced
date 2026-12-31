// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import { leftFor } from './left.ts';

// Catches: a late close dismissing the next account's weekend advice, and a warning hidden as advice.
it('keeps advice and late answers on the account that displayed them, including in memory', () => {
  const noticeScope = cell<string | null>();
  const select = (value: string | null) => noticeScope.set({ is: 'known', value, at: 0 });
  const current = () => leftFor({ noticeScope });
  const advice = { kind: 'weekend', market: 'BTC-PERP' } as const;
  const warning = { ...advice, kind: 'no stop' } as const;
  const answer = { market: advice.market, at: Date.now() };
  localStorage.setItem('glass:left', JSON.stringify({ 'weekend:BTC-PERP': Date.now() + 10000 }));
  select('one');
  const first = current();
  expect(first.isLeft(advice)).toBe(false);
  first.leave(warning);
  expect(first.isLeft(warning)).toBe(false);
  first.hear([answer]);
  select(null);
  current().leave(advice);
  expect(current().isLeft(advice)).toBe(false);
  expect(current().isHeard(answer)).toBe(false);
  select('two');
  first.leave(advice);
  expect(current().isLeft(advice)).toBe(false);
  expect(current().isHeard(answer)).toBe(false);
  select('one');
  expect(current().isLeft(advice)).toBe(true);
  expect(current().isHeard(answer)).toBe(true);
  expect(leftFor({ noticeScope, mode: 'watching' }).isLeft(advice)).toBe(false);
  noticeScope.set({ is: 'old', value: 'one', at: 0 });
  expect(current().isHeard(answer)).toBe(false);
  select('one');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(answer.at + 4 * 86_400_000);
  try {
    expect(current().isLeft(advice)).toBe(false);
    expect(current().isHeard(answer)).toBe(false);
  } finally {
    clock.mockRestore();
    localStorage.clear();
  }
});
