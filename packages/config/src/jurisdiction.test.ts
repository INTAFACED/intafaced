import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MODULE_RULES, REGION_FAIL_CLOSED_ENV, SCREENING_FAIL_CLOSED_ENV, UNRESOLVED_REGION, businessBlockFor, businessBlocksFrom, checkAccess, effectiveRuleFor, isRegionBlocked, isRegionResolved, ruleFor } from './jurisdiction.js';
import { MODULES } from './modules.js';
import { type ScreeningList } from './screening.js';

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

  it('reads a staged block, so the rule does not lean on what ships', () => {
    const staged = businessBlocksFrom([{ region: 'DE', blocked: true }]);
    expect(effectiveRuleFor('bank', 'DE', staged)).toMatchObject({
      source: 'region-block',
      rule: { status: 'blocked', notes: 'Not served in DE' },
    });
    expect(effectiveRuleFor('bank', 'DE')).toEqual({ source: 'default', rule: DEFAULT_MODULE_RULES.bank });
  });

  it('keeps the module rule where no block applies: the override, else the default; the rest of Canada is served', () => {
    expect(effectiveRuleFor('trade', 'GB')).toMatchObject({ source: 'override', rule: { status: 'restricted', minTier: 'full' } });
    expect(effectiveRuleFor('bank', 'GB')).toEqual({ source: 'default', rule: DEFAULT_MODULE_RULES.bank });
    expect(effectiveRuleFor('bank', 'CA')).toEqual({ source: 'default', rule: DEFAULT_MODULE_RULES.bank });
    expect(effectiveRuleFor('bank', UNRESOLVED_REGION)).toMatchObject({ source: 'unresolved', rule: { status: 'blocked' } });
  });
});

/**
 * OWNER 258 (1), "All like you recommend": the launch default for blocked places is Hyperliquid's own restricted list,
 * terms clause 1.6 (https://app.hyperliquid.xyz/terms, "Last updated on June 15, 2026", read 9 Nov 2026): (a) residence
 * or location in the US or Ontario, Canada; (b) sanctioned territories; (c) citizens of sanctioned territories,
 * regardless of their location. Sub-country rows are ISO 3166-2 codes on the same per-country switch.
 */
