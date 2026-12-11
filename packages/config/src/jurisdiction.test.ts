import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODULE_RULES,
  SCREENING_FAIL_CLOSED_ENV,
  UNRESOLVED_REGION,
  businessBlocksFrom,
  checkAccess,
  effectiveRuleFor,
} from './jurisdiction.js';
import { MODULES } from './modules.js';
import { type ScreeningList } from './screening.js';

/**
 * Unset screening refuses. These tests observe sovereignty and region rules,
 * so they pin the screening flag explicitly off. They do not supply a list.
 */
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
