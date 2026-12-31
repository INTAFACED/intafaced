import { expect, it } from 'vitest';
import { Limits } from './limits.js';

// Catches: one person using up what everybody shares, or a full minute that never ends.
it('one person runs out alone, everybody together has a limit too, and the next minute starts again', () => {
  let now = 0;
  const limits = new Limits(2, 3, () => now);
  limits.spend('anna');
  limits.spend('anna');
  expect(() => limits.spend('anna')).toThrow(/Too many/);
  limits.spend('ben');
  expect(() => limits.spend('ben')).toThrow(/Too many/);
  now = 60_000;
  limits.spend('anna');
});
