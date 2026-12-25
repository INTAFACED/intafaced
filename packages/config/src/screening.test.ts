import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SCREENING_ENFORCED_ENVS,
  SCREENING_FAIL_CLOSED_ENV,
  UnscreenedJurisdictionError,
  assertScreeningConfigured,
  businessBlocksFrom,
  checkAccess,
  screeningFailClosedFromEnv,
  type JurisdictionEntry,
} from './jurisdiction.js';
import {
  OWNER_LIST_REQUIRED_ENVS,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
  ScreeningMoneyPostureError,
  UNSET_SCREENING_LIST,
  consultScreeningList,
  envScreeningList,
  evaluateScreeningMoneyPosture,
  ownerListSatisfiesMoneyPosture,
  parseScreeningList,
  screeningMoneyGrade,
} from './screening.js';

const POPULATED = parseScreeningList('AA:placeholder programme,ZY', 'test-fixture-not-a-real-list');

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

describe('screening fail-closed — refuse when list unset (D26-P1-O1)', () => {
  const original = process.env[SCREENING_FAIL_CLOSED_ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
    else process.env[SCREENING_FAIL_CLOSED_ENV] = original;
  });

  it('refuses hosted access when INTAFACED_SCREENING_FAIL_CLOSED is unset', () => {
    delete process.env[SCREENING_FAIL_CLOSED_ENV];
    expect(screeningFailClosedFromEnv({})).toBe(true);
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
    });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.screening_unconfigured');
    expect(d.screening.listConfigured).toBe(false);
    expect(d.screening.readsAsScreenedClean).toBe(false);
  });
});

describe('boot guard — production-like postures refuse to start unscreened', () => {
  it('refuses a local-test:-sourced list in prod/staging — local-test: is not counsel', () => {
    const localTestList = parseScreeningList('KP:programme-ref', 'local-test:sanctions');
    expect(screeningMoneyGrade(localTestList)).toBe('fixture');
    expect(consultScreeningList(localTestList, 'DE').outcome).toBe('fixture');
    for (const appEnv of SCREENING_ENFORCED_ENVS) {
      expect(() =>
        assertScreeningConfigured({
          APP_ENV: appEnv,
          INTAFACED_SANCTIONS_REGIONS: 'KP:programme-ref',
          INTAFACED_SANCTIONS_LIST_SOURCE: 'local-test:sanctions',
        }),
      ).toThrow(ScreeningMoneyPostureError);
    }
  });
});

describe('a business block cannot satisfy the screening guard', () => {
  const COMMERCIAL: readonly JurisdictionEntry[] = [
    { region: '*' },
    { region: 'QQ', blocked: true, reason: 'No licence in this market yet — commercial, not sanctions' },
  ];

  const COMMERCIAL_BLOCKS = businessBlocksFrom(COMMERCIAL);

  it.each(SCREENING_ENFORCED_ENVS)('and refuses the same way for APP_ENV=%s', (appEnv) => {
    expect(() => assertScreeningConfigured({ APP_ENV: appEnv }, COMMERCIAL_BLOCKS)).toThrow(UnscreenedJurisdictionError);
  });
});

describe('money posture — empty and fixtures never read as screened clean (D26-P1-O1)', () => {
  it.each(OWNER_LIST_REQUIRED_ENVS)('evaluateScreeningMoneyPosture refuses unset by name in %s', (appEnv) => {
    const posture = evaluateScreeningMoneyPosture(UNSET_SCREENING_LIST, appEnv);
    expect(posture.allowed).toBe(false);
    expect(posture.code).toBe(SCREENING_REFUSE_UNCONFIGURED);
    expect(posture.readsAsScreenedClean).toBe(false);
    expect(posture.grade).toBe('unconfigured');
  });

  it.each(OWNER_LIST_REQUIRED_ENVS)('evaluateScreeningMoneyPosture refuses fixture by name in %s', (appEnv) => {
    const posture = evaluateScreeningMoneyPosture(POPULATED, appEnv);
    expect(posture.allowed).toBe(false);
    expect(posture.code).toBe(SCREENING_REFUSE_FIXTURE);
    expect(posture.readsAsScreenedClean).toBe(false);
    expect(ownerListSatisfiesMoneyPosture(POPULATED)).toBe(false);
  });

  // Catches: stale screeningMoneyGrade/provenance cache hiding a mutated non-frozen list's fixture marker, or envScreeningList returning a mutable list; types, schemas, lint and existing tests only grade freshly parsed lists once.
  it('freezes envScreeningList for grade caching while always recomputing mutable or half-frozen lists', () => {
    const envList = envScreeningList({
      APP_ENV: 'prod',
      INTAFACED_SANCTIONS_REGIONS: 'AA:counsel record',
      INTAFACED_SANCTIONS_LIST_SOURCE: 'counsel-memo-1',
    });
    expect(Object.isFrozen(envList)).toBe(true);
    expect(Object.isFrozen(envList.regions)).toBe(true);
    expect(envList.regions).toHaveLength(1);
    expect(Object.isFrozen(envList.regions[0])).toBe(true);
    expect(screeningMoneyGrade(envList)).toBe('counsel');
    expect(screeningMoneyGrade(envList)).toBe('counsel');
    const firstAccess = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'DE',
      kycTier: 'none',
      screening: envList,
      screeningFailClosed: true,
    });
    const secondAccess = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'DE',
      kycTier: 'none',
      screening: envList,
      screeningFailClosed: true,
    });
    expect(firstAccess.allowed).toBe(true);
    expect(secondAccess.screening).toBe(firstAccess.screening);

    const mutableRegion = { region: 'AA', reason: 'counsel record', source: 'counsel-memo-1', authority: 'screening' as const };
    const mutableList = {
      regions: [mutableRegion],
      declaration: 'listed' as const,
      configured: true,
      source: 'counsel-memo-1',
    };
    expect(screeningMoneyGrade(mutableList)).toBe('counsel');
    expect(
      checkAccess({ module: 'dex', plane: 'protocol', region: 'DE', kycTier: 'none', screening: mutableList, screeningFailClosed: true })
        .allowed,
    ).toBe(true);
    mutableRegion.reason = 'placeholder';
    expect(screeningMoneyGrade(mutableList)).toBe('fixture');
    expect(
      checkAccess({ module: 'dex', plane: 'protocol', region: 'DE', kycTier: 'none', screening: mutableList, screeningFailClosed: true })
        .code,
    ).toBe(SCREENING_REFUSE_FIXTURE);

    const halfFrozenRegion = { region: 'AA', reason: 'counsel record', source: 'counsel-memo-1', authority: 'screening' as const };
    const halfFrozenList = Object.freeze({
      regions: Object.freeze([halfFrozenRegion]),
      declaration: 'listed' as const,
      configured: true,
      source: 'counsel-memo-1',
    });
    expect(screeningMoneyGrade(halfFrozenList)).toBe('counsel');
    halfFrozenRegion.reason = 'placeholder';
    expect(screeningMoneyGrade(halfFrozenList)).toBe('fixture');
    expect(
      checkAccess({
        module: 'dex',
        plane: 'protocol',
        region: 'DE',
        kycTier: 'none',
        screening: halfFrozenList,
        screeningFailClosed: true,
      }).code,
    ).toBe(SCREENING_REFUSE_FIXTURE);
  });
});
