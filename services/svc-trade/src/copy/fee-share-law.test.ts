import { describe, expect, it } from 'vitest';
import { copyLawResidual, copyLawStatusLine, parseCopyFeeShareLawJson, requirePublishedCopyFeeShareLaw, requirePublishedCopyJurisdictionLaw, UNPUBLISHED_COPY_FEE_SHARE_LAW, UNPUBLISHED_COPY_JURISDICTION_LAW } from './fee-share-law.js';
import { refusePnlLinkedCopyFee } from './fee-share.js';
import { COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, COPY_LAW_RESIDUAL, CopyError } from './errors.js';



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




});


describe('requirePublished*', () => {
  it('fee-share refuse names DIRECTION §8 / D26-P0-02 residual', () => {
    try {
      requirePublishedCopyFeeShareLaw(UNPUBLISHED_COPY_FEE_SHARE_LAW);
      expect.unreachable('should refuse');
    } catch (err) {
      expect(err).toBeInstanceOf(CopyError);
      expect((err as CopyError).code).toBe('trade.copy_fee_share_blank');
      expect((err as CopyError).residual).toBe(COPY_FEE_SHARE_RESIDUAL);
      expect(COPY_FEE_SHARE_RESIDUAL).toContain('leader fee share is not set');
    }
  });

  it('jurisdiction refuse names DIRECTION §8 / D26-P0-15 residual', () => {
    try {
      requirePublishedCopyJurisdictionLaw(UNPUBLISHED_COPY_JURISDICTION_LAW);
      expect.unreachable('should refuse');
    } catch (err) {
      expect(err).toBeInstanceOf(CopyError);
      expect((err as CopyError).code).toBe('trade.copy_jurisdiction_blank');
      expect((err as CopyError).residual).toBe(COPY_JURISDICTION_RESIDUAL);
      expect(COPY_JURISDICTION_RESIDUAL).toContain('served regions is not set');
    }
  });

  it('status line names both refuse-closed blanks', () => {
    const line = copyLawStatusLine(UNPUBLISHED_COPY_FEE_SHARE_LAW, UNPUBLISHED_COPY_JURISDICTION_LAW);
    expect(line).toContain('feeShare=0');
    expect(line).toContain('jurisdiction=0');
    expect(line).toContain('leader_fee_share_unset');
    expect(line).toContain('served_regions_unset');
    expect(copyLawResidual(UNPUBLISHED_COPY_FEE_SHARE_LAW, UNPUBLISHED_COPY_JURISDICTION_LAW)).toBe(COPY_LAW_RESIDUAL);
  });
});

describe('blank leader_share_bps pin — never invent a default', () => {



  it('profit-share / P&L-linked copy fees stay banned', () => {
    let refused: unknown;
    try {
      refusePnlLinkedCopyFee();
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(CopyError);
    expect((refused as CopyError).code).toBe('trade.copy_pnl_fee_forbidden');
    expect((refused as Error).message).toMatch(/does not charge a fee on profit/);
  });
});
