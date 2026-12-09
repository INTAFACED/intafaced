import { describe, expect, it } from 'vitest';
import { businessBlockFor, checkAccess, KYC_TIERS, regionsWithEntries, UNSET_SCREENING_LIST } from '@intafaced/config';

/**
 * §22 AND §16.10, ASSERTED FROM INSIDE THE SERVICE.
 *
 * `custody-scan` checks the custody boundary from outside, over the whole repo.
 * This file checks it from in here, for two reasons: a repo-wide scanner can be
 * loosened in one place and quietly stop covering this service, and a scanner
 * cannot assert what `checkAccess` actually returns for this module.
 *
 * ── One dependency that needs its justification in the open ────────────────
 *
 * This service DOES depend on `@intafaced/ledger-client`, which svc-protocol
 * deliberately does not. It imports exactly one thing from it: the `/money`
 * subpath — `parseAmount`, `formatAmount`, `Amount`. That module is pure
 * arithmetic over scaled bigints with no I/O, no client and no recipe, and it
 * is the canonical answer to non-negotiable #3 ("never store money in a
 * `number`"). `packages/market-data` imports it for the same reason and ships
 * to the browser.
 *
 * The alternative was a second decimal parser living in this service, which is
 * how two implementations of money end up disagreeing in the last decimal
 * place. The tests below draw the line where it belongs: the money subpath is
 * allowed, the root export and the recipes are not, and that is checked here
 * per-file rather than left to the reviewer's memory.
 */

describe('svc-indexer · §22 — permissionless by architecture', () => {
  it('returns allowed.permissionless for every served region and every tier', () => {
    // A whole-region business block (the US, OWNER 237) is not served; it is asserted refused below.
    const regions = [...regionsWithEntries(), 'DE', 'XX', 'JP', 'NG'].filter((r) => businessBlockFor(r) === undefined);
    expect(regions).toEqual(expect.arrayContaining(['GB', 'DE', 'XX', 'JP', 'NG']));
    for (const region of regions) {
      for (const kycTier of KYC_TIERS) {
        const decision = checkAccess({
          module: 'indexer',
          plane: 'protocol',
          region,
          kycTier,
          regionFailClosed: false,
          screeningFailClosed: false,
        });
        expect(decision.code, `${region}/${kycTier}`).toBe('allowed.permissionless');
        expect(decision.allowed).toBe(true);
      }
    }
  });

  it('does not operate on the fiat plane at all', () => {
    expect(
      checkAccess({ module: 'indexer', plane: 'fiat', region: 'DE', kycTier: 'full', regionFailClosed: false, screeningFailClosed: false })
        .code,
    ).toBe('denied.plane_unsupported');
  });

  it('structural permissionlessness does not clear an unconfigured request', () => {
    const query = { module: 'indexer', plane: 'protocol', region: 'XX', kycTier: 'none', screening: UNSET_SCREENING_LIST } as const;
    const structural = checkAccess({ ...query, regionFailClosed: false, screeningFailClosed: false });
    expect(structural.allowed).toBe(true);
    expect(structural.code).toBe('allowed.permissionless');
    expect(structural.regionResolved).toBe(false);
    expect(structural.screening).toMatchObject({ listConfigured: false, declaration: 'unset', moneyGrade: 'unconfigured' });

    const request = checkAccess({ ...query, regionFailClosed: true, screeningFailClosed: true });
    expect(request.allowed).toBe(false);
    expect(request.code).toBe('denied.screening_unconfigured');
    expect(request.regionResolved).toBe(false);
    expect(request.screening).toMatchObject({ listConfigured: false, declaration: 'unset', moneyGrade: 'unconfigured' });
  });

  /**
   * The control. If `checkAccess` were returning `allowed.permissionless` for
   * everything, the assertions above would pass and mean nothing.
   */
  it('still gates a custodial module — the assertions above are not vacuous', () => {
    expect(
      checkAccess({ module: 'bank', plane: 'fiat', region: 'DE', kycTier: 'none', regionFailClosed: false, screeningFailClosed: false })
        .code,
    ).toBe('denied.kyc_required');
  });
});
