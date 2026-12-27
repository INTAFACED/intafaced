import { expect, it } from 'vitest';
import { story } from '../../test/support/histories.js';
import { profiled } from '../../test/support/profile.js';

it('profile', async () => {
  let n = 0;
  await profiled('histories', () => {
    for (let seed = 1; seed <= 300; seed += 1) n += story(seed).verdicts.length;
  });
  expect(n).toBeGreaterThan(0);
}, 600_000);
