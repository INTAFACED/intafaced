import { expect, it } from 'vitest';
import { mergeSetup, setupRequestId, setupValueSchema, type SetupValue } from './setup-preferences.js';

// Catches: one machine's whole setup written over the other's, or a desk that was deleted on one coming back from the other.
it('keeps the newest change of each part, whichever machine is asked first', () => {
  const desktop: SetupValue = {
    'desk/a': { at: 5, is: { name: 'Mornings' } },
    'desk/b': { at: 9, gone: true },
    'desk/c': { at: 1, is: 'c' },
  };
  const laptop: SetupValue = {
    'desk/a': { at: 7, is: { name: 'Evenings' } },
    'desk/b': { at: 3, is: 'old' },
    'desk/d': { at: 2, is: 'd' },
  };
  const both: SetupValue = {
    'desk/a': { at: 7, is: { name: 'Evenings' } },
    'desk/b': { at: 9, gone: true },
    'desk/c': { at: 1, is: 'c' },
    'desk/d': { at: 2, is: 'd' },
  };
  expect(mergeSetup(desktop, laptop)).toEqual(both);
  expect(mergeSetup(laptop, desktop)).toEqual(both);
  expect(mergeSetup(both, laptop)).toEqual(both);
});

it('refuses a part without a time, and gives one write one key whatever the order of its parts', () => {
  expect(setupValueSchema.safeParse({ a: { is: 1 } }).success).toBe(false);
  expect(setupValueSchema.safeParse({ a: { at: 1, is: 1, gone: true } }).success).toBe(false);
  const [a, b]: SetupValue[] = [
    { a: { at: 1, is: 1 }, b: { at: 2, is: 2 } },
    { b: { at: 2, is: 2 }, a: { at: 1, is: 1 } },
  ];
  const keyOf = (userId: string, ifVersion: number, value: SetupValue) =>
    setupRequestId({ userId, namespace: 'charts.templates', ifVersion, value });
  expect(keyOf('U', 3, a!)).toBe(keyOf('u', 3, b!));
  expect(keyOf('u', 4, a!)).not.toBe(keyOf('u', 3, a!));
});
