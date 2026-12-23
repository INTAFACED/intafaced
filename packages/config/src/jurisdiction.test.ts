import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODULE_RULES,
  REGION_FAIL_CLOSED_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  businessBlockFor,
  businessBlocksFrom,
  checkAccess,
  checkCitizenship,
  effectiveRuleFor,
  isRegionBlocked,
  isRegionResolved,
  ruleFor,
  screeningStatus,
} from './jurisdiction.js';
import { MODULES } from './modules.js';
import { UNSET_SCREENING_LIST, parseScreeningList, type ScreeningList } from './screening.js';

const screeningFailClosedAtLoad = process.env[SCREENING_FAIL_CLOSED_ENV];
const appEnvAtLoad = process.env.APP_ENV;
beforeEach(() => {
  process.env.APP_ENV = 'test';
  process.env[SCREENING_FAIL_CLOSED_ENV] = '0';
});
afterEach(() => {
  if (appEnvAtLoad === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = appEnvAtLoad;
  if (screeningFailClosedAtLoad === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
  else process.env[SCREENING_FAIL_CLOSED_ENV] = screeningFailClosedAtLoad;
});

describe('§22 sovereignty law — zero-KYC follows custody', () => {
  it('never lets a protocol-plane module demand KYC, for any region in the matrix', () => {
    const permissionless = Object.values(MODULES).filter((m) => !m.custodial && m.planes.includes('protocol'));
    for (const m of permissionless) {
      for (const region of ['US', 'GB', 'NG', 'ZZ']) {
        const d = checkAccess({ module: m.id, region, plane: 'protocol', kycTier: 'none' });
        expect(d.code, `${m.id} in ${region}`).not.toBe('denied.kyc_required');
      }
    }
  });

  it('gates custodial modules behind the matrix tier', () => {
    const d = checkAccess({ module: 'bank', region: 'DE', plane: 'fiat', kycTier: 'basic' });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.kyc_required');
    expect(d.requiredTier).toBe('full');
    expect(d.regionResolved).toBe(true);
  });

  it('the bridge is custodial and therefore always tiered', () => {
    expect(MODULES.bridge.custodial).toBe(true);
    const d = checkAccess({ module: 'bridge', region: 'DE', plane: 'protocol', kycTier: 'none' });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.kyc_required');
  });
});

/**
 * THE GAP THIS CLOSES (region half).
 *
 * Screening already reports whether a *list* was consulted. The caller's
 * *region* had a second unknown: edge stamps DEFAULT_REGION='XX' on every
 * request, XX is not in the matrix, and checkAccess fell open on defaults —
 * while env comments claimed XX was "restrictive". Allowed decisions for XX
 * and for GB looked the same on the wire.
 *
 * regionResolved (always) + optional denied.region_unknown (fail-closed ON)
 * make the states different. Fail-closed defaults OFF so protocol boot's
 * sovereignty assert (region XX → allowed.permissionless) still holds.
 */
describe('unresolved region is distinguishable — and can fail closed', () => {
  const original = process.env[REGION_FAIL_CLOSED_ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[REGION_FAIL_CLOSED_ENV];
    else process.env[REGION_FAIL_CLOSED_ENV] = original;
  });

  it('treats empty, whitespace, and padded XX as unresolved and refuses them fail-closed', () => {
    const blanks = ['', ' ', '   ', '\t', ' xx ', ' XX ', 'Xx', ' xX '];
    const whitespaceList: ScreeningList = {
      configured: true,
      declaration: 'listed',
      source: 'test-fixture-not-a-real-list',
      regions: [
        {
          region: '   ',
          reason: 'blank is not a region code',
          source: 'test-fixture-not-a-real-list',
          authority: 'screening',
        },
        {
          region: ' XX ',
          reason: 'padded sentinel is not a region code',
          source: 'test-fixture-not-a-real-list',
          authority: 'screening',
        },
      ],
    };
    const whitespaceBlocks = businessBlocksFrom([
      { region: '   ', blocked: true, reason: 'blank is not a region code' },
      { region: ' XX ', blocked: true, reason: 'padded sentinel is not a region code' },
    ]);

    for (const region of blanks) {
      expect(isRegionResolved(region), JSON.stringify(region)).toBe(false);
      const refused = checkAccess({
        module: 'bank',
        plane: 'fiat',
        region,
        kycTier: 'full',
        regionFailClosed: true,
        screeningFailClosed: false,
        screening: whitespaceList,
        business: whitespaceBlocks,
      });
      expect(refused.allowed, JSON.stringify(region)).toBe(false);
      expect(refused.code, JSON.stringify(region)).toBe('denied.region_unknown');
      expect(refused.regionResolved, JSON.stringify(region)).toBe(false);
      expect(ruleFor('bank', region), JSON.stringify(region)).not.toEqual(DEFAULT_MODULE_RULES.bank);
      expect(ruleFor('dex', region).status, JSON.stringify(region)).not.toBe('open');
      expect(businessBlockFor(region, whitespaceBlocks), JSON.stringify(region)).toBeUndefined();
      expect(isRegionBlocked(region, whitespaceList, whitespaceBlocks), JSON.stringify(region)).toBe(false);
    }

    expect(isRegionResolved('GB')).toBe(true);
    expect(isRegionResolved('DE')).toBe(true);
    expect(isRegionResolved('US')).toBe(true);
    expect(ruleFor('trade', 'GB').status).toBe('restricted');
    expect(businessBlockFor('US')?.authority).toBe('business');
  });
});

describe('the US is blocked at launch on the per-country switch (OWNER 237)', () => {
  const CLEAR: ScreeningList = { regions: [], declaration: 'reviewed-empty', configured: true, source: 'TEST fixture' };
  const everyModuleAndPlane = Object.values(MODULES).flatMap((m) => m.planes.map((plane) => ({ module: m.id, plane })));

  it('refuses the US denied.region_blocked on every module and plane, at every tier, blocked by the business', () => {
    expect(everyModuleAndPlane.some((q) => q.plane === 'protocol')).toBe(true);
    for (const q of everyModuleAndPlane) {
      for (const region of ['US', 'us', ' US ']) {
        for (const kycTier of ['none', 'institutional'] as const) {
          const d = checkAccess({ ...q, region, kycTier, screening: CLEAR, screeningFailClosed: false });
          const at = `${q.module}/${q.plane} ${JSON.stringify(region)} ${kycTier}`;
          expect(d.allowed, at).toBe(false);
          expect(d.code, at).toBe('denied.region_blocked');
          expect(d.blockedBy, at).toBe('business');
          expect(d.reason, at).toBe('The United States is not served at launch.');
          expect(d.limitMultiplier, at).toBe(0);
        }
      }
    }
    expect(isRegionBlocked('US', CLEAR)).toBe(true);
  });
});

describe('effectiveRuleFor: a region-wide block decides the effective rule (#11456)', () => {
  const CLEAR: ScreeningList = { regions: [], declaration: 'reviewed-empty', configured: true, source: 'TEST fixture' };

  it('blocks every module in a business-blocked region, as checkAccess refuses it, with the block reason', () => {
    for (const module of Object.keys(MODULES) as (keyof typeof MODULES)[]) {
      for (const [region, reason] of [
        ['US', 'The United States is not served at launch.'],
        ['CA-ON', 'Ontario, Canada is not served at launch.'],
      ] as const) {
        const eff = effectiveRuleFor(module, region);
        expect(eff.source, `${module} ${region}`).toBe('region-block');
        expect(eff.rule.status, `${module} ${region}`).toBe('blocked');
        expect(eff.rule.notes, `${module} ${region}`).toBe(reason);
        const plane = MODULES[module].planes[0]!;
        expect(checkAccess({ module, plane, region, kycTier: 'institutional', screening: CLEAR, screeningFailClosed: false }).code).toBe(
          'denied.region_blocked',
        );
      }
    }
  });
});

/**
 * OWNER 258 (1), "All like you recommend": the launch default for blocked places is Hyperliquid's own restricted list,
 * terms clause 1.6 (https://app.hyperliquid.xyz/terms, "Last updated on June 15, 2026", read 9 Nov 2026): (a) residence
 * or location in the US or Ontario, Canada; (b) sanctioned territories; (c) citizens of sanctioned territories,
 * regardless of their location. Sub-country rows are ISO 3166-2 codes on the same per-country switch.
 */
describe('sub-country rows and citizenship (Hyperliquid terms 1.6, OWNER 258)', () => {
  const CLEAR: ScreeningList = { regions: [], declaration: 'reviewed-empty', configured: true, source: 'TEST fixture' };
  const SUB_LISTED = parseScreeningList('QM-01:TEST subdivision row,QN:TEST country row', 'counsel-memo-TEST');
  const q = { module: 'trade' as const, plane: 'fiat' as const, kycTier: 'institutional' as const, screeningFailClosed: false };

  it('refuses Ontario (CA-ON) as a business block on every module and plane, and never as screening', () => {
    expect(businessBlockFor('CA-ON')).toMatchObject({
      region: 'CA-ON',
      authority: 'business',
      reason: 'Ontario, Canada is not served at launch.',
    });
    for (const m of Object.values(MODULES)) {
      for (const plane of m.planes) {
        const d = checkAccess({ ...q, module: m.id, plane, region: 'ca-on', screening: CLEAR });
        expect(d.allowed, `${m.id}/${plane}`).toBe(false);
        expect(d.code, `${m.id}/${plane}`).toBe('denied.region_blocked');
        expect(d.blockedBy, `${m.id}/${plane}`).toBe('business');
      }
    }
    const status = screeningStatus(UNSET_SCREENING_LIST);
    expect(status.businessBlockedRegions).toContain('CA-ON');
    expect(status.blockedRegions).not.toContain('CA-ON');
    expect(status.configured).toBe(false);
  });

  it('a country block still covers its subdivisions (US-CA is the US)', () => {
    const d = checkAccess({ ...q, region: 'US-CA', screening: CLEAR });
    expect(d.code).toBe('denied.region_blocked');
    expect(d.blockedBy).toBe('business');
  });

  it('refuses citizens of a screened region wherever they live, and their subdivision when listed', () => {
    for (const citizenship of ['QM-01', 'qn', 'QN-07']) {
      const d = checkCitizenship({ citizenship, screening: SUB_LISTED, screeningFailClosed: true });
      expect(d.allowed, citizenship).toBe(false);
      expect(d.code, citizenship).toBe('denied.region_blocked');
      expect(d.blockedBy, citizenship).toBe('screening');
    }
    expect(checkCitizenship({ citizenship: 'QM', screening: SUB_LISTED, screeningFailClosed: true }).allowed).toBe(true);
    expect(checkCitizenship({ citizenship: 'DE', screening: SUB_LISTED, screeningFailClosed: true }).allowed).toBe(true);
  });

  it('a blank screening list refuses citizenship with its typed error, never as clear', () => {
    const d = checkCitizenship({ citizenship: 'US', screening: UNSET_SCREENING_LIST, screeningFailClosed: true });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.screening_unconfigured');
    const fixture = parseScreeningList('QM:placeholder', 'TEST fixture');
    expect(checkCitizenship({ citizenship: 'DE', screening: fixture, screeningFailClosed: true }).code).toBe('denied.screening_fixture');
  });
});
