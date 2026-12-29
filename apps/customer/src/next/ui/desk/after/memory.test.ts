import { afterEach, expect, test, vi } from 'vitest';
import type { Dec, Known, Plug, Who } from '../../../plug';
import { memory, SETTLED } from './memory';

const known = (value: Dec, is: 'known' | 'old' = 'known'): Known<Dec | null> => ({ is, value, at: 0 });
afterEach(() => void vi.useRealTimers());

// Catches: a settled figure outlasting its reading.
test('a settled return stays fixed until its reading ends', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const who = (as: Who['as']): Known<Who> => ({ is: 'known', value: { as, name: null, blocked: null }, at: 0 });
  let current = who('person');
  const m = memory({ who: { read: () => current } } as Plug),
    to = Date.now();
  expect(m.made(to, known('5'))).toBe('5');
  vi.setSystemTime(to + SETTLED + 1);
  // Later prices and refreshes keep the settled amount.
  expect(m.made(to, known('9'))).toBe('5');
  expect(m.made(to, known('9', 'old'))).toBe('5');
  expect(m.made(to, { is: 'unknown', why: 'No answer.' })).toBe('5');
  current = who('visitor');
  expect(m.made(to, { is: 'unknown', why: 'Sign in to see it.' })).toBeNull();
  expect(m.made(to, known('9', 'old'))).toBeNull();
  current = who('person');
  expect(m.made(to, known('7'))).toBe('7');
  expect(m.made(to, { is: 'loading' })).toBeNull();
});
