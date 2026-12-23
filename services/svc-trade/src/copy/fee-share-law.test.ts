import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import {
  copyLawResidual,
  copyLawStatusLine,
  parseCopyFeeShareLawJson,
  parseCopyJurisdictionLawJson,
  requirePublishedCopyFeeShareLaw,
  requirePublishedCopyJurisdictionLaw,
  UNPUBLISHED_COPY_FEE_SHARE_LAW,
  UNPUBLISHED_COPY_JURISDICTION_LAW,
} from './fee-share-law.js';
import { attributeCopyFeeShare, refusePnlLinkedCopyFee, type FeeShareAttributionInput } from './fee-share.js';
import { COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, COPY_LAW_RESIDUAL, CopyError } from './errors.js';

const COPY_DIR = dirname(fileURLToPath(import.meta.url));

function stripTsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('parseCopyFeeShareLawJson', () => {
  it('empty → unpublished (refuse-closed default)', () => {
    expect(parseCopyFeeShareLawJson('')).toEqual(UNPUBLISHED_COPY_FEE_SHARE_LAW);
    expect(parseCopyFeeShareLawJson(null)).toEqual(UNPUBLISHED_COPY_FEE_SHARE_LAW);
    expect(parseCopyFeeShareLawJson('  ')).toEqual(UNPUBLISHED_COPY_FEE_SHARE_LAW);
  });

  it('published false → unpublished', () => {
    expect(parseCopyFeeShareLawJson('{"published":false}')).toEqual(UNPUBLISHED_COPY_FEE_SHARE_LAW);
  });

  it('published true with owner numbers', () => {
    const law = parseCopyFeeShareLawJson(
      JSON.stringify({
        published: true,
        leaderShareBps: 2_500,
        earningsCapPerFollower: '100',
        decayRoundTrips: 10,
        decayShareBps: 500,
      }),
    );
    expect(law.published).toBe(true);
    if (law.published) {
      expect(law.leaderShareBps).toBe(2_500);
      expect(law.earningsCapPerFollower).toBe('100');
      expect(law.decayRoundTrips).toBe(10);
      expect(law.decayShareBps).toBe(500);
    }
  });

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

  it('refuses invent — missing leaderShareBps', () => {
    expect(() => parseCopyFeeShareLawJson(JSON.stringify({ published: true, earningsCapPerFollower: '1' }))).toThrow(CopyError);
  });

  it('refuses unset / null / non-integer leaderShareBps — no invented fee-share', () => {
    const bases = { published: true, earningsCapPerFollower: '1' };
    for (const leaderShareBps of [null, '', '2500', 12.5, -1, 10_001]) {
      expect(() => parseCopyFeeShareLawJson(JSON.stringify({ ...bases, leaderShareBps }))).toThrow(CopyError);
    }
  });

  it('blank owner share bps stays refuse-closed — never invents a rate', () => {
    const blanks: unknown[] = [undefined, null, ''];
    for (const leaderShareBps of blanks) {
      const raw = JSON.stringify({ published: true, earningsCapPerFollower: '1', leaderShareBps });
      try {
        parseCopyFeeShareLawJson(raw);
        expect.unreachable(`should refuse blank leaderShareBps=${String(leaderShareBps)}`);
      } catch (err) {
        expect(err).toBeInstanceOf(CopyError);
        expect((err as CopyError).code).toBe('trade.copy_fee_share_blank');
        expect((err as CopyError).residual).toBe(COPY_FEE_SHARE_RESIDUAL);
      }
    }
    expect(() => parseCopyFeeShareLawJson(JSON.stringify({ published: true, earningsCapPerFollower: '1' }))).toThrow(
      expect.objectContaining({ code: 'trade.copy_fee_share_blank', residual: COPY_FEE_SHARE_RESIDUAL }),
    );
  });
});

describe('parseCopyJurisdictionLawJson', () => {
  it('empty → unpublished', () => {
    expect(parseCopyJurisdictionLawJson('')).toEqual(UNPUBLISHED_COPY_JURISDICTION_LAW);
  });

  it('published allowlist uppercases regions', () => {
    const law = parseCopyJurisdictionLawJson(JSON.stringify({ published: true, allowedRegions: ['sg', 'Ae'] }));
    expect(law).toEqual({ published: true, allowedRegions: ['SG', 'AE'] });
  });

  it('refuses invent — missing allowedRegions', () => {
    expect(() => parseCopyJurisdictionLawJson(JSON.stringify({ published: true }))).toThrow(CopyError);
  });

  it('published empty allowlist is valid (serve none — not invent)', () => {
    expect(parseCopyJurisdictionLawJson(JSON.stringify({ published: true, allowedRegions: [] }))).toEqual({
      published: true,
      allowedRegions: [],
    });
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
  it('unpublished law has no bps field to fall through as a fee-share', () => {
    expect(UNPUBLISHED_COPY_FEE_SHARE_LAW).toEqual({ published: false });
    expect(UNPUBLISHED_COPY_FEE_SHARE_LAW).not.toHaveProperty('leaderShareBps');
    expect(UNPUBLISHED_COPY_FEE_SHARE_LAW).not.toHaveProperty('decayShareBps');
  });

  it('requirePublished refuses unpublished — never returns a default bps', () => {
    try {
      requirePublishedCopyFeeShareLaw(UNPUBLISHED_COPY_FEE_SHARE_LAW);
      expect.unreachable('should refuse');
    } catch (err) {
      expect(err).toBeInstanceOf(CopyError);
      expect((err as CopyError).code).toBe('trade.copy_fee_share_blank');
    }
  });

  it('production copy sources must not default leader_share_bps or ship profit-share', () => {
    const files = readdirSync(COPY_DIR).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const code = stripTsComments(readFileSync(join(COPY_DIR, name), 'utf8'));
      expect(code, name).not.toMatch(/\bDEFAULT_[A-Z0-9_]*BPS\b/);
      expect(code, name).not.toMatch(/leaderShareBps\s*\?\?/);
      expect(code, name).not.toMatch(/leaderShareBps\s*=\s*\d/);
      expect(code, name).not.toMatch(/leader_share_bps\s*[:=]\s*\d/);
      expect(code, name).not.toMatch(/\bprofitShareBps\b/);
      expect(code, name).not.toMatch(/\bprofit_share_bps\b/);
    }
  });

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

describe('what a lead trader is owed of one real fee', () => {
  const law = { published: true, leaderShareBps: 5_000, earningsCapPerFollower: '10', decayRoundTrips: 3, decayShareBps: 1_000 } as const;
  const share = (over: Partial<FeeShareAttributionInput>) =>
    attributeCopyFeeShare({
      law,
      fillId: 'fill-1',
      leaderId: 'leader',
      followerId: 'follower',
      assetId: 'USDT',
      followerFillNotional: parseAmount('1000'),
      protocolFeeBps: 10,
      fillFeeAmount: parseAmount('1'),
      roundTripsThisPeriod: 0,
      earningsPaidThisPeriod: 0n,
      feeShareKilled: false,
      ...over,
    });

  it.each([
    ['half of the fee', { fee: '1', trips: 0, paid: '0' }, { bps: 5_000, owed: '0.5', skipped: null }],
    ['of the fee paid, never of the size', { fee: '0.7', trips: 2, paid: '0' }, { bps: 5_000, owed: '0.35', skipped: null }],
    ['the lower share from the third round trip on', { fee: '1', trips: 3, paid: '0' }, { bps: 1_000, owed: '0.1', skipped: null }],
    ['only what the cap leaves', { fee: '1', trips: 0, paid: '9.8' }, { bps: 5_000, owed: '0.2', skipped: null }],
    ['nothing once the cap is reached', { fee: '1', trips: 0, paid: '10' }, { bps: 5_000, owed: '0', skipped: 'cap_reached' }],
    ['rounded down', { fee: '0.000000000000000003', trips: 0, paid: '0' }, { bps: 5_000, owed: '0.000000000000000001', skipped: null }],
    ['nothing of too small a fee', { fee: '0.000000000000000001', trips: 0, paid: '0' }, { bps: 5_000, owed: '0', skipped: 'zero_share' }],
  ])('%s', (_name, given, want) => {
    const got = share({
      fillFeeAmount: parseAmount(given.fee),
      roundTripsThisPeriod: given.trips,
      earningsPaidThisPeriod: parseAmount(given.paid),
    });
    expect({ bps: got.appliedShareBps, owed: formatAmount(got.cappedLeaderShare), skipped: got.skippedReason }).toEqual(want);
  });

  it.each([
    ['a share the owner has not set', { law: UNPUBLISHED_COPY_FEE_SHARE_LAW }, 'trade.copy_fee_share_blank'],
    ['a stopped share', { feeShareKilled: true }, 'trade.copy_fee_share_killed'],
    ['a fee nobody recorded', { fillFeeAmount: undefined }, 'trade.copy_settle_refused'],
    ['a fee below zero', { fillFeeAmount: -1n }, 'trade.copy_settle_refused'],
  ])('refuses %s', (_name, over, code) => {
    expect(() => share(over)).toThrow(expect.objectContaining({ code }));
  });
});
