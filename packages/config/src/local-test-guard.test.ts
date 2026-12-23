import { describe, expect, it } from 'vitest';
import {
  BETA_POSTURE_ENV,
  BETA_POSTURE_VALUE,
  LOCAL_TEST_FIXTURE_REFUSE_CODE,
  LocalTestFixtureError,
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  TEST_BUSINESS_BLOCKS_ENV,
  baseEnvSchema,
  loadEnv,
  screeningFailClosedFromEnv,
} from './index.js';

type Env = Record<string, string | undefined>;

const ENV_MATRIX: ReadonlyArray<readonly [string, string | undefined, boolean]> = [
  ['dev', 'dev', true],
  ['test', 'test', true],
  ['staging', 'staging', false],
  ['prod', 'prod', false],
  ['unset', undefined, false],
  ['empty', '', false],
];

const withApp = (appEnv: string | undefined, rest: Env): Env => (appEnv === undefined ? { ...rest } : { ...rest, APP_ENV: appEnv });

const REAL_LIST: Env = { [SANCTIONS_REGIONS_ENV]: 'KP:programme ref,IR:programme ref', [SANCTIONS_SOURCE_ENV]: 'counsel-memo-2026-08-01' };

describe('screeningFailClosedFromEnv runtime backstop', () => {
  it('ignores off when APP_ENV names a non-dev/test environment', () => {
    for (const appEnv of ['staging', 'prod', 'production', 'DEV']) {
      expect(screeningFailClosedFromEnv({ APP_ENV: appEnv, [SCREENING_FAIL_CLOSED_ENV]: 'off' })).toBe(true);
    }
  });
});

describe('loadEnv enforces assertNoLocalTestFixtures before schema defaults (#4611)', () => {
  describe.each(ENV_MATRIX)('APP_ENV=%s', (_label, appEnv, allowed) => {
    const loadWith = (rest: Env) => () => loadEnv(baseEnvSchema, withApp(appEnv, rest));

    it('refuses ZZ screening list outside explicit dev/test', () => {
      const env: Env = { [SANCTIONS_REGIONS_ENV]: 'ZZ:local-test-stand-in', [SANCTIONS_SOURCE_ENV]: 'counsel-memo' };
      if (allowed) expect(loadWith(env)).not.toThrow();
      else expect(loadWith(env)).toThrow(LocalTestFixtureError);
    });

    it('refuses INTAFACED_SCREENING_FAIL_CLOSED=off outside explicit dev/test', () => {
      const env: Env = { ...REAL_LIST, [SCREENING_FAIL_CLOSED_ENV]: 'off' };
      if (allowed) expect(loadWith(env)).not.toThrow();
      else expect(loadWith(env)).toThrow(LocalTestFixtureError);
    });

    it('refuses LOCAL_TEST_KMS and INTAFACED_TEST_BUSINESS_BLOCKS outside explicit dev/test', () => {
      if (allowed) {
        expect(loadWith({ LOCAL_TEST_KMS: '1' })).not.toThrow();
        expect(loadWith({ [TEST_BUSINESS_BLOCKS_ENV]: 'TEST:AA' })).not.toThrow();
      } else {
        expect(loadWith({ LOCAL_TEST_KMS: '1' })).toThrow(LOCAL_TEST_FIXTURE_REFUSE_CODE);
        expect(loadWith({ [TEST_BUSINESS_BLOCKS_ENV]: 'TEST:AA' })).toThrow(LOCAL_TEST_FIXTURE_REFUSE_CODE);
      }
    });
  });

  it('allows a ZZ screening list under beta posture while still refusing fail-closed=off and LOCAL_TEST_KMS', () => {
    const beta: Env = { APP_ENV: 'staging', [BETA_POSTURE_ENV]: BETA_POSTURE_VALUE };
    expect(() =>
      loadEnv(baseEnvSchema, { ...beta, [SANCTIONS_REGIONS_ENV]: 'ZZ:local-test-stand-in', [SANCTIONS_SOURCE_ENV]: 'test-fixture' }),
    ).not.toThrow();
    expect(() => loadEnv(baseEnvSchema, { ...beta, [SCREENING_FAIL_CLOSED_ENV]: 'off' })).toThrow(LocalTestFixtureError);
    expect(() => loadEnv(baseEnvSchema, { ...beta, LOCAL_TEST_KMS: '1' })).toThrow(LocalTestFixtureError);
  });
});
