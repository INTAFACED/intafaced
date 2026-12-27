import { afterAll, describe, expect, it } from 'vitest';
import { ABOUT_TRADES, examine, stopExamining } from '../../test/support/histories.js';

// If the histories of `judge.test.ts` were too kind to notice a fault that was really there, 0 wrong ones there would say little.
// The other three faults stand in `judge-faults-times.test.ts`, so that two machines can share the work.
describe('the judge', () => {
  afterAll(stopExamining);

  it.each(Object.keys(ABOUT_TRADES) as (keyof typeof ABOUT_TRADES)[])(
    'the same histories notice a judge for whom %s',
    async (fault) => {
      const { wrong } = await examine(1, 800, fault);
      expect(wrong.length).toBeGreaterThan(0);
    },
    600_000,
  );
});
