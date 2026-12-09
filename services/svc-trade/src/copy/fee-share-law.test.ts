import { describe, expect, it } from 'vitest';
import { parseCopyFeeShareLawJson } from './fee-share-law.js';
import { COPY_FEE_SHARE_RESIDUAL, CopyError } from './errors.js';

describe('parseCopyFeeShareLawJson', () => {
  it('refuses an unparsable or negative earnings cap before publish', () => {
    const base = { published: true, leaderShareBps: 2_500, decayRoundTrips: 10, decayShareBps: 500 };
    for (const earningsCapPerFollower of ['12.34.56', '-1']) {
      try {
        parseCopyFeeShareLawJson(JSON.stringify({ ...base, earningsCapPerFollower }));
        expect.unreachable(`should refuse earningsCapPerFollower=${earningsCapPerFollower}`);
      } catch (err) {
        expect(err).toBeInstanceOf(CopyError);
        expect((err as CopyError).code).toBe('trade.copy_fee_share_blank');
        expect((err as CopyError).residual).toBe(COPY_FEE_SHARE_RESIDUAL);
      }
    }
  });

  it('publishes a positive decimal cap as the owner string', () => {
    const law = parseCopyFeeShareLawJson(
      JSON.stringify({
        published: true,
        leaderShareBps: 2_500,
        earningsCapPerFollower: '10.5',
        decayRoundTrips: 10,
        decayShareBps: 500,
      }),
    );
    expect(law.published).toBe(true);
    if (law.published) {
      expect(law.earningsCapPerFollower).toBe('10.5');
      expect(typeof law.earningsCapPerFollower).toBe('string');
    }
  });

  it('keeps an earnings cap with trailing zero decimals as written', () => {
    const law = parseCopyFeeShareLawJson(
      JSON.stringify({
        published: true,
        leaderShareBps: 1337,
        earningsCapPerFollower: '7331.00',
        decayRoundTrips: 37,
        decayShareBps: 4321,
      }),
    );
    expect(law.published).toBe(true);
    if (law.published) {
      expect(law.earningsCapPerFollower).toBe('7331.00');
      expect(typeof law.earningsCapPerFollower).toBe('string');
    }
  });
});
