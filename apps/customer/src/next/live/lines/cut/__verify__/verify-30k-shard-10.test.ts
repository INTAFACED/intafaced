import { describe, it } from 'vitest';
import { runBestCut30kShard } from './run-30k-shard.testkit.ts';

describe('BEST CUT 30k proof — shard 10/10', () => {
  it('verifies 3,000 made-up crashes against literal brute force + 300 large-lot crashes with 0 mismatches', () => {
    runBestCut30kShard(10);
  }, 1_200_000);
});
