import { expect, it } from 'vitest';
import { PerMinute } from './callers.js';

it('each caller has a number of calls a minute, and what is refused does not count', () => {
  let now = 90_000;
  const calls = new PerMinute(2, () => now);
  expect([calls.take('a'), calls.take('a'), calls.take('a'), calls.take('a'), calls.take('b')]).toEqual([0, 0, 30, 30, 0]);
  now = 119_999;
  expect(calls.take('a')).toBe(1);
  now = 120_000;
  expect([calls.take('a'), calls.take('a'), calls.take('a')]).toEqual([0, 0, 60]);
});
