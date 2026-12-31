import { afterAll, describe, expect, it } from 'vitest';
import { ABOUT_TIMES, examine, stopExamining } from '../../test/support/histories.js';

// If the histories of `judge.test.ts` were too kind to notice a fault that was really there, 0 wrong ones there would say little.
// The other three faults stand in `judge-faults-trades.test.ts`, so that two machines can share the work.
describe('the judge', () => {
  afterAll(stopExamining);

  it.each(Object.keys(ABOUT_TIMES) as (keyof typeof ABOUT_TIMES)[])(
    'the same histories notice a judge for whom %s',
    async (fault) => {
      const { wrong } = await examine(1, 800, fault);
      expect(wrong.length).toBeGreaterThan(0);
    },
    600_000,
  );
});
