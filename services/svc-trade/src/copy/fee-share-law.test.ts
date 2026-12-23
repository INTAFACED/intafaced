import { describe, expect, it } from 'vitest';
import { parseCopyFeeShareLawJson } from './fee-share-law.js';
import { CopyError } from './errors.js';

describe('parseCopyFeeShareLawJson', () => {
  it('refuses unset / null / non-integer leaderShareBps — no invented fee-share', () => {
    const bases = { published: true, earningsCapPerFollower: '1' };
    for (const leaderShareBps of [null, '', '2500', 12.5, -1, 10_001]) {
      expect(() => parseCopyFeeShareLawJson(JSON.stringify({ ...bases, leaderShareBps }))).toThrow(CopyError);
    }
  });
});
