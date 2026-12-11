import { describe, expect, it } from 'vitest';
import { assertScreeningConfigured, checkAccess, checkCitizenship } from './jurisdiction.js';
import { SANCTIONED_LIST_ROWS, SANCTIONED_ROWS_SOURCE_UNSIGNED, SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV, SCREENING_REVIEWED_EMPTY, ScreeningListError, UNSIGNED_SANCTIONS_ROWS_ENV, configuredScreeningList, screeningListFromRows } from './screening.js';

const ROWS_LIST = screeningListFromRows();
const AGREED_CODES = ['CU', 'IR', 'KP', 'SY', 'UA-43', 'UA-40', 'UA-14', 'UA-09', 'UA-65', 'UA-23'];


describe('which list a process screens with', () => {




  it('an env list replaces the rows in production', () => {
    for (const appEnv of ['prod']) {
      const list = configuredScreeningList({
        APP_ENV: appEnv,
        [SANCTIONS_REGIONS_ENV]: 'AA:TEST override',
        [SANCTIONS_SOURCE_ENV]: 'TEST record',
      });
      expect(
        list.regions.map((r) => r.region),
        appEnv,
      ).toEqual(['AA']);
      expect(list.source, appEnv).toBe('TEST record');
    }
    expect(() =>
      assertScreeningConfigured({ APP_ENV: 'prod', [SANCTIONS_REGIONS_ENV]: 'AA:TEST override', [SANCTIONS_SOURCE_ENV]: 'TEST record' }),
    ).not.toThrow();
  });

  it.each(['dev', 'test'])('on APP_ENV=%s an env list adds to the unsigned rows, so a TEST list never serves North Korea', (appEnv) => {
    const env = {
      APP_ENV: appEnv,
      [SANCTIONS_REGIONS_ENV]: 'AA:TEST stand-in, CU:TEST own reason',
      [SANCTIONS_SOURCE_ENV]: 'TEST record',
    };
    const list = configuredScreeningList(env);
    expect(list.regions.map((r) => r.region)).toEqual(['AA', 'CU', ...AGREED_CODES.filter((c) => c !== 'CU')]);
    expect(list.regions.find((r) => r.region === 'CU')?.reason).toBe('TEST own reason');
    expect(list.regions.find((r) => r.region === 'KP')?.source).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);
    expect(list.source).toBe('TEST record');
    expect(list.declaration).toBe('listed');
    const kp = checkAccess({ module: 'identity', region: 'KP', plane: 'fiat', kycTier: 'none', screening: list });
    expect(kp.allowed).toBe(false);
    expect(checkCitizenship({ citizenship: 'KP', screening: list }).allowed).toBe(false);
    expect(checkAccess({ module: 'identity', region: 'DE', plane: 'fiat', kycTier: 'none', screening: list }).allowed).toBe(true);
    expect(configuredScreeningList({ ...env, [UNSIGNED_SANCTIONS_ROWS_ENV]: 'off' }).regions.map((r) => r.region)).toEqual(['AA', 'CU']);
  });

  it('signed rows keep the operator override as it is, on test too', () => {
    const signed = SANCTIONED_LIST_ROWS.map((r) => ({ ...r, signature: { signedBy: 'TEST', signedAt: '2026-11-10', record: 'TEST' } }));
    const list = configuredScreeningList(
      { APP_ENV: 'test', [SANCTIONS_REGIONS_ENV]: 'AA:TEST override', [SANCTIONS_SOURCE_ENV]: 'TEST record' },
      signed,
    );
    expect(list.regions.map((r) => r.region)).toEqual(['AA']);
  });

  it('`none` keeps its attribution rule and replaces the rows in production; on test the rows still apply', () => {
    expect(() => configuredScreeningList({ APP_ENV: 'test', [SANCTIONS_REGIONS_ENV]: SCREENING_REVIEWED_EMPTY })).toThrow(
      ScreeningListError,
    );
    const prod = configuredScreeningList({
      APP_ENV: 'prod',
      [SANCTIONS_REGIONS_ENV]: SCREENING_REVIEWED_EMPTY,
      [SANCTIONS_SOURCE_ENV]: 'TEST record',
    });
    expect(prod.declaration).toBe('reviewed-empty');
    expect(prod.regions).toEqual([]);
    const test = configuredScreeningList({
      APP_ENV: 'test',
      [SANCTIONS_REGIONS_ENV]: SCREENING_REVIEWED_EMPTY,
      [SANCTIONS_SOURCE_ENV]: 'TEST record',
    });
    expect(test.declaration).toBe('listed');
    expect(test.regions.map((r) => r.region)).toEqual(AGREED_CODES);
  });


});

describe('residence and citizenship read the same rows', () => {



  it.each(['UA-65', 'UA-23'])('%s refuses a sign-up and a trade like the other Ukrainian rows', (region) => {
    const signUp = checkAccess({ module: 'identity', plane: 'fiat', region, kycTier: 'none', screening: ROWS_LIST, business: [] });
    expect(signUp.code).toBe('denied.region_blocked');
    expect(signUp.blockedBy).toBe('screening');
    const trade = checkAccess({ module: 'trade', plane: 'fiat', region, kycTier: 'full', screening: ROWS_LIST, business: [] });
    expect(trade.code).toBe('denied.region_blocked');
    expect(trade.blockedBy).toBe('screening');
    const citizen = checkCitizenship({ citizenship: region, screening: ROWS_LIST });
    expect(citizen.code).toBe('denied.region_blocked');
    expect(citizen.blockedBy).toBe('screening');
  });

});
