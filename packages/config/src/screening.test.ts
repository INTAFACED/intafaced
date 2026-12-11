import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SCREENING_ENFORCED_ENVS,
  SCREENING_FAIL_CLOSED_ENV,
  SHIPPED_BUSINESS_BLOCKS,
  UnscreenedJurisdictionError,
  activeScreeningList,
  assertScreeningConfigured,
  businessBlockFor,
  businessBlockedRegions,
  businessBlocksFrom,
  checkAccess,
  isRegionBlocked,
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
  SHIPPED_SCREENING_REGIONS,
  ScreeningListError,
  ScreeningMoneyPostureError,
  UNSET_SCREENING_LIST,
  consultScreeningList,
  envScreeningList,
  evaluateScreeningMoneyPosture,
  ownerListSatisfiesBoot,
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

describe('parsing the configured list', () => {
  it('treats absent, empty and whitespace-only as UNCONFIGURED, not as clear', () => {
    for (const raw of [undefined, '', '   ', ' , , ']) {
      const list = parseScreeningList(raw);
      expect(list.configured, JSON.stringify(raw)).toBe(false);
      expect(list.regions).toEqual([]);
    }
  });

  it('parses codes with and without reasons, and upper-cases them', () => {
    const list = parseScreeningList('aa:because,ZY');
    expect(list.configured).toBe(true);
    expect(list.regions.map((r) => r.region)).toEqual(['AA', 'ZY']);
    expect(list.regions[0]?.reason).toBe('because');
    expect(list.regions[1]?.reason).toContain('ZY');
  });

  it('throws on a malformed entry rather than silently skipping it', () => {
    expect(() => parseScreeningList('AA,NOTACODE')).toThrow(ScreeningListError);
  });

  it('rejects a duplicate region — one entry means one reason to maintain', () => {
    expect(() => parseScreeningList('AA:first,aa:second')).toThrow(ScreeningListError);
  });
});

describe('the state is observable — "screened and clear" vs "screened nothing"', () => {
  it('says NOT CONFIGURED rather than reporting a comfortable zero', () => {
    const status = screeningStatus(UNSET_SCREENING_LIST);
    expect(status.configured).toBe(false);
    expect(status.blockedRegions).toEqual([]);
    expect(status.summary).toContain('NOT CONFIGURED');
    expect(status.summary).toContain('nothing has been screened');
  });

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

  it('carries the difference on an ALLOWED decision, where it used to be invisible', () => {
    const query = { module: 'dex', plane: 'protocol', region: 'QQ', kycTier: 'none' } as const;

    const unscreened = checkAccess({ ...query, screening: UNSET_SCREENING_LIST });
    const screened = checkAccess({ ...query, screening: POPULATED });

    expect(unscreened.allowed).toBe(true);
    expect(screened.allowed).toBe(true);
    expect(unscreened.code).toBe(screened.code);

    expect(unscreened.screening.listConfigured).toBe(false);
    expect(unscreened.screening.blockedRegionCount).toBe(0);
    expect(screened.screening.listConfigured).toBe(true);
    expect(screened.screening.blockedRegionCount).toBe(2);
    expect(screened.screening.source).toBe('test-fixture-not-a-real-list');
    expect(unscreened.screening.readsAsScreenedClean).toBe(false);
    expect(screened.screening.readsAsScreenedClean).toBe(false);
    expect(screened.screening.moneyGrade).toBe('fixture');
  });

  it('carries provenance on denials too, including the plane-unsupported early return', () => {
    const d = checkAccess({ module: 'pay', plane: 'protocol', region: 'QQ', kycTier: 'full', screening: POPULATED });
    expect(d.code).toBe('denied.plane_unsupported');
    expect(d.screening.listConfigured).toBe(true);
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

  it('refuses unset when screeningFailClosed is armed on the query', () => {
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
      screeningFailClosed: true,
    });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.screening_unconfigured');
    expect(d.screening.listConfigured).toBe(false);
    expect(d.reason).toContain(SCREENING_FAIL_CLOSED_ENV);
    expect(d.reason).toMatch(/must not invent list content/i);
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

  it('does not refuse counsel-grade reviewed-empty or listed', () => {
    const reviewed = parseScreeningList(SCREENING_REVIEWED_EMPTY, 'counsel-memo-ref');
    const cleared = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: reviewed,
      screeningFailClosed: true,
    });
    expect(cleared.allowed).toBe(true);
    expect(cleared.screening.declaration).toBe('reviewed-empty');
    expect(cleared.screening.readsAsScreenedClean).toBe(true);

    const counselListed = parseScreeningList('AA:programme-ref', 'counsel-memo-ref');
    const listed = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: counselListed,
      screeningFailClosed: true,
    });
    expect(listed.allowed).toBe(true);
    expect(listed.screening.listConfigured).toBe(true);
    expect(listed.screening.readsAsScreenedClean).toBe(true);
  });

  it('refuses a placeholder/test list in a money posture — not screened clean', () => {
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'QQ',
      kycTier: 'none',
      screening: POPULATED,
      screeningFailClosed: true,
    });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe(SCREENING_REFUSE_FIXTURE);
    expect(d.screening.readsAsScreenedClean).toBe(false);
    expect(d.screening.moneyGrade).toBe('fixture');
  });

  it('query flag wins over a false env', () => {
    process.env[SCREENING_FAIL_CLOSED_ENV] = '0';
    const d = checkAccess({
      module: 'trade',
      plane: 'fiat',
      region: 'QQ',
      kycTier: 'full',
      screening: UNSET_SCREENING_LIST,
      screeningFailClosed: true,
    });
    expect(d.code).toBe('denied.screening_unconfigured');
  });
});

describe('a populated list actually screens', () => {
  it('refuses a listed region on the PROTOCOL plane, KYC gate or not', () => {
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'AA', kycTier: 'none', screening: POPULATED });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.region_blocked');
    expect(d.reason).toBe('placeholder programme');
  });

  it('refuses a listed region on the CUSTODIAL plane even at the top tier', () => {
    const d = checkAccess({ module: 'trade', plane: 'fiat', region: 'AA', kycTier: 'institutional', screening: POPULATED });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.region_blocked');
  });

  it('refuses regardless of the case the region arrives in', () => {
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'zy', kycTier: 'none', screening: POPULATED });
    expect(d.code).toBe('denied.region_blocked');
  });

  it('allows a region that is NOT on the list', () => {
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'QQ', kycTier: 'none', screening: POPULATED });
    expect(d.allowed).toBe(true);
  });

  it('leaves the rest of the matrix alone — an unlisted region keeps its tier gate', () => {
    const d = checkAccess({ module: 'bank', plane: 'fiat', region: 'DE', kycTier: 'basic', screening: POPULATED });
    expect(d.code).toBe('denied.kyc_required');
  });

  it('isRegionBlocked answers from the configured list, not only the matrix', () => {
    expect(isRegionBlocked('AA', POPULATED)).toBe(true);
    expect(isRegionBlocked('QQ', POPULATED)).toBe(false);
    expect(isRegionBlocked('AA', UNSET_SCREENING_LIST)).toBe(false);
  });
});

describe('ordering: sanctions screening survives the permissionless short-circuit, KYC does not', () => {
  it('still resolves a non-listed region to allowed.permissionless AFTER screening', () => {
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'QQ', kycTier: 'none', screening: POPULATED });
    expect(d.code).toBe('allowed.permissionless');
    expect(d.screening.listConfigured).toBe(true);
  });

  it('never returns allowed.permissionless for a listed region, at any tier', () => {
    for (const kycTier of ['none', 'basic', 'full', 'institutional'] as const) {
      const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'AA', kycTier, screening: POPULATED });
      expect(d.code, kycTier).toBe('denied.region_blocked');
    }
  });

  it('the protocol module itself keeps its §22 guarantee for a non-listed region', () => {
    const d = checkAccess({ module: 'protocol', plane: 'protocol', region: 'XX', kycTier: 'none', screening: POPULATED });
    expect(d.code).toBe('allowed.permissionless');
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

  it('refuses a placeholder list in prod/staging — fixture is not counsel', () => {
    for (const appEnv of SCREENING_ENFORCED_ENVS) {
      try {
        assertScreeningConfigured({ APP_ENV: appEnv, INTAFACED_SANCTIONS_REGIONS: 'AA:placeholder' });
        expect.unreachable(`fixture must not boot ${appEnv}`);
      } catch (e) {
        expect(e).toBeInstanceOf(ScreeningMoneyPostureError);
        const error = e as ScreeningMoneyPostureError;
        expect(error.code).toBe(SCREENING_REFUSE_FIXTURE);
        expect(error.message).toContain(`APP_ENV=${appEnv}`);
        expect(error.message).toMatch(/must not invent country codes/i);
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

  it('boots in prod once a counsel-grade list is supplied', () => {
    const status = assertScreeningConfigured({
      APP_ENV: 'prod',
      INTAFACED_SANCTIONS_REGIONS: 'AA:programme-ref',
      INTAFACED_SANCTIONS_LIST_SOURCE: 'counsel-memo-ref',
    });
    expect(status.configured).toBe(true);
    expect(status.blockedRegions).toEqual(['AA']);
    expect(status.readsAsScreenedClean).toBe(true);
    expect(status.moneyGrade).toBe('counsel');
  });

  it('keeps development frictionless — dev and test boot on the unsigned rows and say so', () => {
    for (const appEnv of ['dev', 'test']) {
      const status = assertScreeningConfigured({ APP_ENV: appEnv });
      expect(status.configured, appEnv).toBe(true);
      expect(status.source, appEnv).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);
      expect(status.summary, appEnv).toContain('UNSIGNED: dev/test only');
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

  it('is NOT counted as screening coverage, however many there are', () => {
    const status = screeningStatus(UNSET_SCREENING_LIST, COMMERCIAL_BLOCKS);

    expect(status.configured).toBe(false);
    expect(status.declaration).toBe('unset');

    expect(status.blockedRegions).toEqual([]);
    expect(status.businessBlockedRegions).toEqual(['QQ']);
  });

  it('leaves the prod boot guard refusing, with a commercial block staged and seen', () => {
    let thrown: unknown;
    try {
      assertScreeningConfigured({ APP_ENV: 'prod' }, COMMERCIAL_BLOCKS);
      expect.unreachable('a commercial block must not satisfy the sanctions guard');
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(UnscreenedJurisdictionError);
    const error = thrown as UnscreenedJurisdictionError;

    expect(error.businessBlockedRegions).toEqual(['QQ']);
    expect(error.message).toContain('QQ');
    expect(error.message).toContain('do NOT satisfy this');
  });

  it.each(SCREENING_ENFORCED_ENVS)('and refuses the same way for APP_ENV=%s', (appEnv) => {
    expect(() => assertScreeningConfigured({ APP_ENV: appEnv }, COMMERCIAL_BLOCKS)).toThrow(UnscreenedJurisdictionError);
  });

  it('is not satisfied by many commercial blocks either', () => {
    const many = businessBlocksFrom([
      { region: '*' },
      { region: 'QQ', blocked: true, reason: 'no licence' },
      { region: 'XA', blocked: true, reason: 'market not opened' },
      { region: 'XB', blocked: true, reason: 'placeholder' },
    ]);
    expect(many).toHaveLength(3);
    expect(() => assertScreeningConfigured({ APP_ENV: 'prod' }, many)).toThrow(UnscreenedJurisdictionError);
  });

  it('and the guard IS satisfied by the screening authority with the same block still staged', () => {
    const status = assertScreeningConfigured(
      { APP_ENV: 'prod', INTAFACED_SANCTIONS_REGIONS: 'AA:programme-ref', INTAFACED_SANCTIONS_LIST_SOURCE: 'counsel-memo-ref' },
      COMMERCIAL_BLOCKS,
    );
    expect(status.configured).toBe(true);
    expect(status.declaration).toBe('listed');
    expect(status.blockedRegions).toEqual(['AA']);
    expect(status.businessBlockedRegions).toEqual(['QQ']);
  });

  it('a business block does not become a ScreenedRegion, so it cannot be merged back in by accident', () => {
    for (const b of COMMERCIAL_BLOCKS) expect(b.authority).not.toBe('screening');
  });

  it('an unexplained block refuses in both directions rather than being read as either', () => {
    const unexplained: readonly JurisdictionEntry[] = [{ region: '*' }, { region: 'QQ', blocked: true }];
    const blocks = businessBlocksFrom(unexplained);

    expect(blocks).toHaveLength(1);
    const status = screeningStatus(UNSET_SCREENING_LIST, blocks);
    expect(status.configured).toBe(false);
    expect(isRegionBlocked('QQ', UNSET_SCREENING_LIST, blocks)).toBe(true);
  });
});

describe('a commercial block refuses the region, and says the business refused it', () => {
  const COMMERCIAL_BLOCKS = businessBlocksFrom([
    { region: '*' },
    { region: 'QQ', blocked: true, reason: 'No licence in this market yet — commercial, not sanctions' },
  ]);

  it('refuses on the custodial plane and attributes it to the business', () => {
    const query = { module: 'trade', plane: 'fiat', region: 'QQ', kycTier: 'institutional', screening: UNSET_SCREENING_LIST } as const;

    const blocked = checkAccess({ ...query, business: COMMERCIAL_BLOCKS });
    expect(blocked.allowed).toBe(false);
    expect(blocked.code).toBe('denied.region_blocked');
    expect(blocked.blockedBy).toBe('business');
    expect(blocked.reason).toBe('No licence in this market yet — commercial, not sanctions');

    expect(checkAccess(query).allowed).toBe(true);
  });

  it('refuses regardless of the case the region arrives in', () => {
    const d = checkAccess({
      module: 'trade',
      plane: 'fiat',
      region: 'qq',
      kycTier: 'institutional',
      screening: UNSET_SCREENING_LIST,
      business: COMMERCIAL_BLOCKS,
    });
    expect(d.code).toBe('denied.region_blocked');
  });

  it('§24 Lane A: the region check runs BEFORE the permissionless short-circuit', () => {
    const query = { module: 'dex', plane: 'protocol', region: 'QQ', kycTier: 'none', screening: UNSET_SCREENING_LIST } as const;

    const blocked = checkAccess({ ...query, business: COMMERCIAL_BLOCKS });
    expect(blocked.code).toBe('denied.region_blocked');
    expect(blocked.blockedBy).toBe('business');

    expect(checkAccess(query).code).toBe('allowed.permissionless');
  });

  it('and a permissionless caller in a region nobody blocks is still allowed', () => {
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'ZY',
      kycTier: 'none',
      screening: UNSET_SCREENING_LIST,
      business: COMMERCIAL_BLOCKS,
    });
    expect(d.code).toBe('allowed.permissionless');
    expect(d.blockedBy).toBeUndefined();
  });

  it('screening wins the attribution when both authorities name the same region', () => {
    const both = businessBlocksFrom([{ region: '*' }, { region: 'AA', blocked: true, reason: 'commercial reason' }]);
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'AA', kycTier: 'none', screening: POPULATED, business: both });

    expect(d.code).toBe('denied.region_blocked');
    expect(d.blockedBy).toBe('screening');
    expect(d.reason).toBe('placeholder programme');
    expect(d.reason).not.toContain('commercial');
  });

  it('isRegionBlocked answers true from the business half of the OR', () => {
    expect(isRegionBlocked('QQ', UNSET_SCREENING_LIST, COMMERCIAL_BLOCKS)).toBe(true);
    expect(isRegionBlocked('qq', UNSET_SCREENING_LIST, COMMERCIAL_BLOCKS)).toBe(true);
    expect(isRegionBlocked('QQ', UNSET_SCREENING_LIST, SHIPPED_BUSINESS_BLOCKS)).toBe(false);
  });

  it('businessBlockFor and businessBlockedRegions read the staged set', () => {
    expect(businessBlockedRegions(COMMERCIAL_BLOCKS)).toEqual(['QQ']);
    expect(businessBlockFor('qq', COMMERCIAL_BLOCKS)?.authority).toBe('business');
    expect(businessBlockFor('qq', COMMERCIAL_BLOCKS)?.source).toBe('JURISDICTION_MATRIX');
    expect(businessBlockFor('QQ', SHIPPED_BUSINESS_BLOCKS)).toBeUndefined();
  });
});

describe('every refusal records which authority made it', () => {
  it('attributes a screening-list refusal to the screening authority', () => {
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'AA', kycTier: 'none', screening: POPULATED });
    expect(d.code).toBe('denied.region_blocked');
    expect(d.blockedBy).toBe('screening');
  });
});

describe('the deliberately-empty list is a distinct, attributable state', () => {
  const ATTESTED = {
    APP_ENV: 'prod',
    INTAFACED_SANCTIONS_REGIONS: SCREENING_REVIEWED_EMPTY,
    INTAFACED_SANCTIONS_LIST_SOURCE: 'counsel-memo-ref',
  };

  it('satisfies the boot guard when it is attributed', () => {
    const status = assertScreeningConfigured(ATTESTED);
    expect(status.declaration).toBe('reviewed-empty');
    expect(status.configured).toBe(true);
    expect(status.blockedRegions).toEqual([]);
  });

  it('REFUSES without attribution — an unsigned "none" is indistinguishable from silencing the guard', () => {
    expect(() => assertScreeningConfigured({ APP_ENV: 'prod', INTAFACED_SANCTIONS_REGIONS: SCREENING_REVIEWED_EMPTY })).toThrow(
      ScreeningListError,
    );
  });

  it('is a DIFFERENT state from unset, not merely a different summary', () => {
    const reviewed = parseScreeningList(SCREENING_REVIEWED_EMPTY, 'counsel-memo-ref');
    expect(reviewed.declaration).toBe('reviewed-empty');
    expect(UNSET_SCREENING_LIST.declaration).toBe('unset');

    expect(reviewed.regions).toEqual(UNSET_SCREENING_LIST.regions);
    expect(reviewed.declaration).not.toBe(UNSET_SCREENING_LIST.declaration);
  });

  it('names the authority in the summary rather than reading as a clean tick', () => {
    const status = screeningStatus(parseScreeningList(SCREENING_REVIEWED_EMPTY, 'counsel-memo-ref'), []);
    expect(status.summary).toContain('DELIBERATELY EMPTY');
    expect(status.summary).toContain('INTAFACED_SANCTIONS_LIST_SOURCE');
    expect(status.sourceSet).toBe(true);
    expect(status.summary).not.toContain('counsel-memo-ref');
    expect(status.summary).toContain('recorded decision');
  });

  it('rides on every decision, so a zero count is legible', () => {
    const reviewed = parseScreeningList(SCREENING_REVIEWED_EMPTY, 'counsel-memo-ref');
    const d = checkAccess({ module: 'dex', plane: 'protocol', region: 'QQ', kycTier: 'none', screening: reviewed });

    expect(d.allowed).toBe(true);
    expect(d.screening.listConfigured).toBe(true);
    expect(d.screening.blockedRegionCount).toBe(0);
    expect(d.screening.declaration).toBe('reviewed-empty');
    expect(d.screening.readsAsScreenedClean).toBe(true);
  });

  it('is case-insensitive, because config files are typed by people', () => {
    expect(parseScreeningList('NONE', 'ref').declaration).toBe('reviewed-empty');
    expect(parseScreeningList(' None ', 'ref').declaration).toBe('reviewed-empty');
  });

  it('is not a list entry — "none,AA" is a malformed list, not an attestation', () => {
    expect(() => parseScreeningList('none,AA', 'ref')).toThrow(ScreeningListError);
  });
});

describe('money posture — empty and fixtures never read as screened clean (D26-P1-O1)', () => {
  const COUNSEL = parseScreeningList('AA:programme-ref', 'counsel-memo-ref');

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

  it('dev may boot on a fixture gap but still does not read as clean', () => {
    const posture = evaluateScreeningMoneyPosture(POPULATED, 'dev');
    expect(posture.allowed).toBe(true);
    expect(posture.code).toBe('allowed.screening_dev_gap');
    expect(posture.readsAsScreenedClean).toBe(false);
  });

  it('counsel-grade listed is the only clean money posture', () => {
    expect(screeningMoneyGrade(COUNSEL)).toBe('counsel');
    expect(ownerListSatisfiesMoneyPosture(COUNSEL)).toBe(true);
    const posture = evaluateScreeningMoneyPosture(COUNSEL, 'prod');
    expect(posture.allowed).toBe(true);
    expect(posture.code).toBe('allowed.screening_counsel');
    expect(posture.readsAsScreenedClean).toBe(true);
    expect(consultScreeningList(COUNSEL, 'QQ').outcome).toBe('clear');
  });
});

describe('what ships', () => {
  it('ships no blocklist — the mechanism is armed, the contents are counsel’s', () => {
    const shipped = activeScreeningList({});
    expect(shipped.configured).toBe(false);
    expect(shipped.declaration).toBe('unset');
    expect(shipped.regions).toEqual([]);
    expect(SHIPPED_SCREENING_REGIONS).toEqual([]);
    expect(envScreeningList({})).toBe(UNSET_SCREENING_LIST);
    expect(ownerListSatisfiesBoot(UNSET_SCREENING_LIST)).toBe(false);
    expect(ownerListSatisfiesMoneyPosture(UNSET_SCREENING_LIST)).toBe(false);
  });

  it('an empty list cannot silently pass a hit — consult is unconsulted, not clear', () => {
    const consult = consultScreeningList(UNSET_SCREENING_LIST, 'QQ');
    expect(consult.outcome).toBe('unconsulted');
    expect(consult.outcome).not.toBe('clear');
    expect(consult.declaration).toBe('unset');

    const listed = parseScreeningList('AA:placeholder programme', 'test-fixture-not-a-real-list');
    expect(consultScreeningList(listed, 'AA').outcome).toBe('hit');
    expect(consultScreeningList(listed, 'QQ').outcome).toBe('fixture');
    expect(consultScreeningList(listed, 'QQ').outcome).not.toBe('clear');
  });

  it('prod and staging still refuse to boot without an owner list', () => {
    expect([...SCREENING_ENFORCED_ENVS]).toEqual([...OWNER_LIST_REQUIRED_ENVS]);
    for (const appEnv of OWNER_LIST_REQUIRED_ENVS) {
      expect(ownerListSatisfiesBoot(envScreeningList({ APP_ENV: appEnv }))).toBe(false);
      expect(() => assertScreeningConfigured({ APP_ENV: appEnv })).toThrow(UnscreenedJurisdictionError);
    }
  });
});

describe('subdivision rows in the screening list', () => {
  it('parses a subdivision code next to a country code, upper-cased, reason kept', () => {
    const list = parseScreeningList('qm-01:TEST row, QM-B2 ,QN', 'counsel-memo-TEST');
    expect(list.regions.map((r) => r.region)).toEqual(['QM-01', 'QM-B2', 'QN']);
    expect(list.regions[0]!.reason).toBe('TEST row');
    expect(list.declaration).toBe('listed');
  });

  it('still refuses malformed codes without printing them', () => {
    for (const raw of ['QM-', 'QM-ABCD', 'QMX-1', 'QM_01', '-01']) {
      expect(() => parseScreeningList(raw, 'x'), raw).toThrow(ScreeningListError);
      try {
        parseScreeningList(raw, 'x');
      } catch (e) {
        expect((e as Error).message).not.toContain(raw);
      }
    }
  });

  it('consults a subdivision against its own row and its country row, never the other way', () => {
    const list = parseScreeningList('QM-01:sub,QN:country', 'counsel-memo-TEST');
    expect(consultScreeningList(list, 'qm-01').outcome).toBe('hit');
    expect(consultScreeningList(list, 'QN-05').outcome).toBe('hit');
    expect(consultScreeningList(list, 'QM').outcome).toBe('clear');
    expect(consultScreeningList(list, 'QM-02').outcome).toBe('clear');
  });
});
