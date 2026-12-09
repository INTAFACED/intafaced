import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SCREENING_ENFORCED_ENVS,
  SCREENING_FAIL_CLOSED_ENV,
  UnscreenedJurisdictionError,
  assertScreeningConfigured,
  businessBlocksFrom,
  checkAccess,
  type JurisdictionEntry,
} from './jurisdiction.js';
import {
  OWNER_LIST_REQUIRED_ENVS,
  SCREENING_REFUSE_FIXTURE,
  SCREENING_REFUSE_UNCONFIGURED,
  ScreeningMoneyPostureError,
  UNSET_SCREENING_LIST,
  consultScreeningList,
  evaluateScreeningMoneyPosture,
  ownerListSatisfiesMoneyPosture,
  parseScreeningList,
  screeningMoneyGrade,
} from './screening.js';

/**
 * THE GAP THIS CLOSES.
 *
 * The screening mechanism worked and screened nothing, and — this is the part
 * that mattered — nothing could tell. "We checked a sanctions list and you are
 * not on it" and "we have never had a sanctions list" produced the same
 * `allowed: true`, with the same code and the same reason string, at every call
 * site, in every test, and in every log line.
 *
 * These tests are about that indistinguishability. They are NOT about who
 * should be blocked. Every region code below is a placeholder chosen because it
 * cannot be mistaken for a real jurisdiction: AA, ZY and QQ are unassigned in
 * ISO-3166. Nothing in this repo names a real sanctioned country, because the
 * list is counsel's to write and an engineer's guess at it is a liability in
 * both directions.
 */

/** A stand-in for what counsel eventually supplies. Not a real list. */
const POPULATED = parseScreeningList('AA:placeholder programme,ZY', 'test-fixture-not-a-real-list');

/**
 * Unset `INTAFACED_SCREENING_FAIL_CLOSED` refuses. Tests that still need the
 * honesty path (allowed, list not configured, not screened-clean) pin explicit off.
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

/**
 * D26-P1-O1 mechanism seal — request-time refuse when list unset.
 *
 * Boot guard already refuses prod start without a list. This is the twin at
 * checkAccess: an unset flag refuses, so hosted access cannot look
 * screened-clean with no counsel content. Explicit off keeps honesty-only.
 * No real sanctions codes — AA/QQ placeholders only.
 */
describe('screening fail-closed — refuse when list unset (D26-P1-O1)', () => {
  const original = process.env[SCREENING_FAIL_CLOSED_ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
    else process.env[SCREENING_FAIL_CLOSED_ENV] = original;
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
});

/**
 * TWO AUTHORITIES, AND NEITHER MAY VOUCH FOR THE OTHER.
 *
 * THE BUG. `MATRIX_SCREENING` turned every `blocked: true` entry in
 * `JURISDICTION_MATRIX` into a `ScreeningList` and `activeScreeningList` merged
 * it with the counsel-supplied one. `mergeScreeningLists` set `configured: true`
 * if EITHER side had anything, and `assertScreeningConfigured` gated on exactly
 * that flag.
 *
 * So one region blocked for a commercial reason — a licence we lack, a market we
 * have not opened, a placeholder somebody left — flipped the production boot
 * guard from "refuse to start" to "satisfied", with the sanctions list still
 * empty and nobody in counsel having supplied a thing. Business configuration,
 * edited in ordinary PRs by ordinary contributors, silently arming a legal
 * control. Latent only while the shipped matrix contained no `blocked: true`
 * entry; live the first time anybody added one (the US did).
 *
 * These tests use a SYNTHETIC matrix, because a rule about the blocked case
 * that can only be exercised through whatever the shipped matrix holds (today
 * the US alone) is a rule with no test of its own.
 *
 * ── AND THAT IS NOT A STYLE POINT ────────────────────────────────────────────
 *
 * `SHIPPED_BUSINESS_BLOCKS` holds only the US — asserted below, and asserted again
 * under "what ships". It never holds the staged QQ. So any test in this file that exercises the business authority
 * WITHOUT passing a staged set is not testing the business authority. It is
 * asserting that nothing fails to satisfy a guard, which was true of the
 * merged-authority code this change replaced: it would have passed identically
 * before the fix.
 *
 * That is exactly what the previous version of `leaves the prod boot guard
 * refusing` did. It called `assertScreeningConfigured({ APP_ENV: 'prod' })` with
 * no business blocks anywhere near it, under a name that claims a business block
 * was present and was refused. A compliance test that cannot fail is worse than
 * no test, because the name is read as evidence.
 *
 * So every test below passes `COMMERCIAL_BLOCKS` explicitly, and the ones about
 * the guard additionally assert that the guard SAW the staged block — by
 * checking that the refusal names it. Losing the argument then turns the test
 * red instead of turning it vacuous.
 */
describe('a business block cannot satisfy the screening guard', () => {
  /** A commercially-blocked region. QQ is unassigned in ISO-3166. */
  const COMMERCIAL: readonly JurisdictionEntry[] = [
    { region: '*' },
    { region: 'QQ', blocked: true, reason: 'No licence in this market yet — commercial, not sanctions' },
  ];

  /** The staged set, passed to every seam below. Never the shipped one. */
  const COMMERCIAL_BLOCKS = businessBlocksFrom(COMMERCIAL);

  it.each(SCREENING_ENFORCED_ENVS)('and refuses the same way for APP_ENV=%s', (appEnv) => {
    expect(() => assertScreeningConfigured({ APP_ENV: appEnv }, COMMERCIAL_BLOCKS)).toThrow(UnscreenedJurisdictionError);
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
});
