import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SCREENING_ENFORCED_ENVS,
  SCREENING_FAIL_CLOSED_ENV,
  UnscreenedJurisdictionError,
  activeScreeningList,
  assertScreeningConfigured,
  businessBlocksFrom,
  checkAccess,
  screeningFailClosedFromEnv,
  screeningStatus,
  type JurisdictionEntry,
} from './jurisdiction.js';
import {
  OWNER_LIST_REQUIRED_ENVS,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
  SCREENING_REVIEWED_EMPTY,
  SANCTIONED_ROWS_SOURCE_UNSIGNED,
  ScreeningMoneyPostureError,
  UNSET_SCREENING_LIST,
  consultScreeningList,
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

describe('the state is observable — "screened and clear" vs "screened nothing"', () => {
  it('keeps the regions and the provenance in-process, and out of the summary, once a list exists', () => {
    const status = screeningStatus(POPULATED);
    expect(status.configured).toBe(true);
    expect(status.blockedRegions).toEqual(['AA', 'ZY']);
    expect(status.source).toContain('test-fixture-not-a-real-list');
    expect(status.sourceSet).toBe(true);
    expect(status.summary).toContain('FIXTURE');
    expect(status.summary).toContain('2 region(s)');
    expect(status.summary).not.toContain('test-fixture-not-a-real-list');
    expect(status.summary).not.toMatch(/\bAA\b|\bZY\b/);
    expect(status.readsAsScreenedClean).toBe(false);
  });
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

  it('isolates the protocol startup custody probe while real requests retain default screening refusal', () => {
    delete process.env[SCREENING_FAIL_CLOSED_ENV];
    const startup = checkAccess({
      module: 'protocol',
      plane: 'protocol',
      region: 'XX',
      kycTier: 'none',
      regionFailClosed: false,
      screeningFailClosed: false,
      screening: UNSET_SCREENING_LIST,
    });
    expect(startup.code).toBe('allowed.permissionless');
    expect(startup.regionResolved).toBe(false);
    expect(startup.screening.declaration).toBe('unset');
    expect(startup.screening.listConfigured).toBe(false);
    expect(startup.screening.readsAsScreenedClean).toBe(false);
    const request = checkAccess({
      module: 'protocol',
      plane: 'protocol',
      region: 'XX',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
    });
    expect(request.allowed).toBe(false);
    expect(request.code).toBe('denied.screening_unconfigured');
    expect(request.regionResolved).toBe(false);
    expect(request.screening).toEqual(startup.screening);
  });

  it('explicit off keeps honesty-only allow with listConfigured false', () => {
    process.env[SCREENING_FAIL_CLOSED_ENV] = 'off';
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
    });
    expect(d.allowed).toBe(true);
    expect(d.screening.listConfigured).toBe(false);
    expect(d.screening.declaration).toBe('unset');
    expect(d.screening.readsAsScreenedClean).toBe(false);
  });

  it.each(['', '   ', 'tru', 'disabled', '2'])('refuses blank or malformed flag %j through checkAccess', (flag) => {
    process.env[SCREENING_FAIL_CLOSED_ENV] = flag;
    const d = checkAccess({
      module: 'bank',
      plane: 'fiat',
      region: ' GB ',
      kycTier: 'full',
      screening: UNSET_SCREENING_LIST,
    });
    expect(d.code).toBe('denied.screening_unconfigured');
    expect(d.regionResolved).toBe(true);
    expect(d.screening.readsAsScreenedClean).toBe(false);
  });

  it.each(['0', ' FALSE ', 'No', ' off '])('keeps explicit off %j honest through checkAccess', (flag) => {
    process.env[SCREENING_FAIL_CLOSED_ENV] = flag;
    const d = checkAccess({
      module: 'bank',
      plane: 'fiat',
      region: ' GB ',
      kycTier: 'full',
      screening: UNSET_SCREENING_LIST,
    });
    expect(d.allowed).toBe(true);
    expect(d.screening.listConfigured).toBe(false);
    expect(d.screening.readsAsScreenedClean).toBe(false);
  });

  it('reads INTAFACED_SCREENING_FAIL_CLOSED from the environment', () => {
    expect(screeningFailClosedFromEnv({})).toBe(true);
    expect(screeningFailClosedFromEnv({ [SCREENING_FAIL_CLOSED_ENV]: '1' })).toBe(true);
    expect(screeningFailClosedFromEnv({ [SCREENING_FAIL_CLOSED_ENV]: 'true' })).toBe(true);
    expect(screeningFailClosedFromEnv({ [SCREENING_FAIL_CLOSED_ENV]: 'yes' })).toBe(true);
    expect(screeningFailClosedFromEnv({ [SCREENING_FAIL_CLOSED_ENV]: 'on' })).toBe(true);
    expect(screeningFailClosedFromEnv({ APP_ENV: 'test', [SCREENING_FAIL_CLOSED_ENV]: 'no' })).toBe(false);
    expect(screeningFailClosedFromEnv({ APP_ENV: 'test', [SCREENING_FAIL_CLOSED_ENV]: '0' })).toBe(false);
    expect(screeningFailClosedFromEnv({ APP_ENV: 'test', [SCREENING_FAIL_CLOSED_ENV]: 'false' })).toBe(false);

    process.env[SCREENING_FAIL_CLOSED_ENV] = 'yes';
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
    });
    expect(d.code).toBe('denied.screening_unconfigured');
  });
});

describe('boot guard — production-like postures refuse to start unscreened', () => {
  it.each(SCREENING_ENFORCED_ENVS)('throws for APP_ENV=%s with no list', (appEnv) => {
    expect(() => assertScreeningConfigured({ APP_ENV: appEnv })).toThrow(UnscreenedJurisdictionError);
  });

  it.each(SCREENING_ENFORCED_ENVS)('empty and whitespace refuse by name for APP_ENV=%s', (appEnv) => {
    for (const raw of [undefined, '', '   ', ' , , ']) {
      try {
        assertScreeningConfigured({ APP_ENV: appEnv, INTAFACED_SANCTIONS_REGIONS: raw });
        expect.unreachable(`should have thrown for ${JSON.stringify(raw)}`);
      } catch (e) {
        expect(e).toBeInstanceOf(UnscreenedJurisdictionError);
        const error = e as UnscreenedJurisdictionError;
        expect(error.code).toBe(SCREENING_REFUSE_UNCONFIGURED);
        expect(error.message).toContain(`APP_ENV=${appEnv}`);
        expect(error.message).toContain(SCREENING_REFUSE_UNCONFIGURED);
      }
    }
  });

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

  it('refuses an unconfigured list when APP_ENV is unset', () => {
    expect(() => assertScreeningConfigured({})).toThrow(UnscreenedJurisdictionError);
  });
});

describe('the process-wide list is read from the environment', () => {
  const original = process.env.INTAFACED_SANCTIONS_REGIONS;
  afterEach(() => {
    if (original === undefined) delete process.env.INTAFACED_SANCTIONS_REGIONS;
    else process.env.INTAFACED_SANCTIONS_REGIONS = original;
  });

  it('picks up a change with no reset hook for anyone to forget', () => {
    expect(activeScreeningList().source).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);

    process.env.INTAFACED_SANCTIONS_REGIONS = 'AA:placeholder';
    expect(activeScreeningList().regions.map((r) => r.region)).toEqual([
      'AA',
      'CU',
      'IR',
      'KP',
      'SY',
      'UA-43',
      'UA-40',
      'UA-14',
      'UA-09',
      'UA-65',
      'UA-23',
    ]);

    expect(checkAccess({ module: 'dex', plane: 'protocol', region: 'AA', kycTier: 'none' }).code).toBe('denied.region_blocked');

    delete process.env.INTAFACED_SANCTIONS_REGIONS;
    expect(activeScreeningList().source).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);

    const appEnv = process.env.APP_ENV;
    delete process.env.APP_ENV;
    try {
      expect(activeScreeningList().configured).toBe(false);
    } finally {
      process.env.APP_ENV = appEnv;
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

describe('the deliberately-empty list is a distinct, attributable state', () => {
  it('names the authority in the summary rather than reading as a clean tick', () => {
    const status = screeningStatus(parseScreeningList(SCREENING_REVIEWED_EMPTY, 'counsel-memo-ref'), []);
    expect(status.summary).toContain('DELIBERATELY EMPTY');
    expect(status.summary).toContain('INTAFACED_SANCTIONS_LIST_SOURCE');
    expect(status.sourceSet).toBe(true);
    expect(status.summary).not.toContain('counsel-memo-ref');
    expect(status.summary).toContain('recorded decision');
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
});
