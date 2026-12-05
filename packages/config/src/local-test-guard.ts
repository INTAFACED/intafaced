import {
  BETA_POSTURE_ENV,
  LOCAL_TEST_MARKER_PREFIX,
  hasLocalTestMarker,
  isBetaPostureEnv,
  isExplicitDevOrTest,
  isUserAssignedRegionCode,
} from './app-env.js';
import { SCREENING_FAIL_CLOSED_ENV, TEST_BUSINESS_BLOCKS_ENV, screeningFailClosedIsExplicitlyOff } from './jurisdiction.js';
import {
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  UNSIGNED_SANCTIONS_ROWS_ENV,
  envScreeningList,
  screeningLooksLikeFixture,
  type ScreeningList,
} from './screening.js';

/**
 * Boot guard: local-test stand-ins refuse to run outside an explicit dev/test
 * process. See app-env.ts for why the raw `APP_ENV` is read (unset = NOT dev).
 *
 * It runs inside `loadEnv`, like `assertProductionPosture` and `assertBetaPosture`,
 * so every service that loads its environment gets it with no per-service wiring
 * to forget. Entrypoints that skip `loadEnv` call it directly alongside
 * `assertProductionPosture`.
 *
 * Checks, in a process that is not explicitly dev/test:
 *   1. `INTAFACED_SCREENING_FAIL_CLOSED` must not be an explicit off value.
 *   2. The env screening list must not be a stand-in: no `ZZ`, no `local-test:`
 *      or fixture marker in its source or reasons, and not made up only of
 *      user-assigned codes. `XK` (Kosovo) is a real, counsel-usable code and
 *      never counts as user-assigned.
 *   3. `LOCAL_TEST_KMS` must not be set. A local-test instrument key is a
 *      stand-in, and every service that calls this guard refuses it.
 *   4. `INTAFACED_TEST_BUSINESS_BLOCKS` must not be set (a TEST business block;
 *      `checkAccess` also ignores it outside dev/test).
 *
 * In the beta posture (`isBetaPosture`: staging on TEST networks) check 2 is skipped: the labelled TEST list is the
 * beta's list. Checks 1, 3 and 4 still refuse there, so screening stays fail-closed.
 *
 * It does NOT say the list is complete or counsel-approved; that stays with
 * `assertScreeningConfigured` and the owner. It only refuses the stand-ins.
 */

type RawEnv = Record<string, unknown>;

function readString(env: RawEnv, key: string): string | undefined {
  const value = env[key];
  return typeof value === 'string' ? value : undefined;
}

const GUARD_KEYS = [
  'APP_ENV',
  BETA_POSTURE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  UNSIGNED_SANCTIONS_ROWS_ENV,
  TEST_BUSINESS_BLOCKS_ENV,
  'LOCAL_TEST_KMS',
] as const;

function guardEnv(env: RawEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const key of GUARD_KEYS) {
    const value = readString(env, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Stable code carried on `LocalTestFixtureError` for logs and tests. */
export const LOCAL_TEST_FIXTURE_REFUSE_CODE = 'config.local_test_fixture_outside_dev_test' as const;

export { isUserAssignedRegionCode } from './app-env.js';

/** Why a screening list looks like a local-test stand-in. Empty means it does not. */
export function screeningListStandInIssues(list: ScreeningList): string[] {
  const issues: string[] = [];
  const codes = list.regions.map((r) => r.region);
  if (codes.some((c) => c.toUpperCase() === 'ZZ')) {
    issues.push('the screening list contains the user-assigned code ZZ (a local-test stand-in)');
  }
  const texts = [list.source, ...list.regions.flatMap((r) => [r.source, r.reason])];
  if (texts.some(hasLocalTestMarker)) {
    issues.push(`the screening list carries a ${LOCAL_TEST_MARKER_PREFIX} marker in its source or reasons`);
  } else if (screeningLooksLikeFixture(...texts)) {
    issues.push('the screening list is marked as a placeholder/test fixture in its source or reasons');
  }
  if (codes.length > 0 && codes.every(isUserAssignedRegionCode)) {
    issues.push(`every code in the screening list is user-assigned (${codes.join(', ')}), so none is a real jurisdiction`);
  }
  return issues;
}

export class LocalTestFixtureError extends Error {
  readonly code = LOCAL_TEST_FIXTURE_REFUSE_CODE;
  constructor(
    readonly appEnv: string | null,
    readonly issues: readonly string[],
  ) {
    super(
      `LOCAL-TEST STAND-INS ARE NOT ALLOWED HERE (APP_ENV=${appEnv === null || appEnv === '' ? '<unset>' : appEnv}, ${LOCAL_TEST_FIXTURE_REFUSE_CODE}). Refusing to start.\n` +
        `Stand-ins are only allowed when APP_ENV is exactly "dev" or "test". An unset APP_ENV counts as NOT dev.\n  - ${issues.join('\n  - ')}`,
    );
    this.name = 'LocalTestFixtureError';
  }
}

/** Every stand-in found in `env`. Always empty for an explicit dev/test process. */
export function localTestFixtureIssues(env: RawEnv = process.env): string[] {
  if (isExplicitDevOrTest(readString(env, 'APP_ENV'))) return [];
  const raw = guardEnv(env);
  const issues: string[] = [];
  if (screeningFailClosedIsExplicitlyOff(raw)) {
    issues.push(`${SCREENING_FAIL_CLOSED_ENV} is set to an explicit off value (screening would let unscreened regions through)`);
  }
  // The beta posture (app-env.ts) may screen against the labelled TEST list; screening still fails closed there.
  if (!isBetaPostureEnv(raw)) issues.push(...screeningListStandInIssues(envScreeningList(raw)));
  const testBlocks = raw[TEST_BUSINESS_BLOCKS_ENV];
  if (typeof testBlocks === 'string' && testBlocks.trim() !== '') {
    issues.push(`${TEST_BUSINESS_BLOCKS_ENV} is set (a TEST business block)`);
  }
  const localTestKms = raw.LOCAL_TEST_KMS;
  if (typeof localTestKms === 'string' && localTestKms.trim() !== '') {
    issues.push('LOCAL_TEST_KMS is set');
  }
  return issues;
}

/** Throws `LocalTestFixtureError` if a local-test stand-in is configured outside explicit dev/test. */
export function assertNoLocalTestFixtures(env: RawEnv = process.env): void {
  const issues = localTestFixtureIssues(env);
  if (issues.length > 0) {
    const appEnv = typeof env.APP_ENV === 'string' ? env.APP_ENV : null;
    throw new LocalTestFixtureError(appEnv, issues);
  }
}
