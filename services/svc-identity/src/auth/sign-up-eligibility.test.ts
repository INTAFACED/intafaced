import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEligible, countryListUnset, SignUpError, type SignUpDetails } from './sign-up.js';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

/**
 * Sign-up's residence and citizenship check against Hyperliquid's restricted list, the launch default (
 * terms clause 1.6 at https://app.hyperliquid.xyz/terms, "Last updated on June 15, 2026", read 9 Nov 2026):
 * (a) residence in the US or Ontario is refused, (b) residence in a screened region is refused, (c) citizens of a
 * screened region are refused wherever they live. No database: nothing is written before this check.
 *
 * The screening list here is a TEST fixture, like the one in sign-up.pg.test.ts: sign-up takes real ISO countries
 * only, so its rows are real codes (the brief's UA-43 example, and KP as in the pg test). It is not a sanctions list
 * and ships nowhere; the shipped list is the counsel-set INTAFACED_SANCTIONS_REGIONS.
 */
const ENV = ['INTAFACED_SANCTIONS_REGIONS', 'INTAFACED_SANCTIONS_LIST_SOURCE', 'INTAFACED_SCREENING_FAIL_CLOSED', 'APP_ENV'] as const;
const saved: Record<string, string | undefined> = {};
const NOW = new Date('2026-11-09T00:00:00Z');
const DEPS = { minAgeYears: 18 };

function input(over: Partial<SignUpDetails> = {}): SignUpDetails {
  return {
    handle: 'eligible',
    email: 'eligible@example.test',
    password: 'not-checked-here',
    country: 'DE',
    usPerson: false,
    dateOfBirth: '1990-01-01',
    accountType: 'individual',
    ...over,
  } as SignUpDetails;
}

function codeOf(over: Partial<SignUpDetails>): string {
  try {
    assertEligible(DEPS, input(over), NOW);
    return 'allowed';
  } catch (e) {
    if (e instanceof SignUpError) return e.code;
    throw e;
  }
}

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k];
  process.env.INTAFACED_SANCTIONS_REGIONS = 'UA-43:TEST fixture subdivision row,KP:TEST fixture country row';
  process.env.INTAFACED_SANCTIONS_LIST_SOURCE = 'counsel-memo-TEST for the sign-up test';
  process.env.INTAFACED_SCREENING_FAIL_CLOSED = '1';
  process.env.APP_ENV = 'test';
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('sign-up residence and citizenship (Hyperliquid terms 1.6, OWNER 258)', () => {
  it('sign-in reads the list as unset exactly when sign-up refuses identity.screening_unset (J-identity-22 #1)', () => {
    expect(countryListUnset()).toBe(false);
    expect(codeOf({ country: 'DE' })).toBe('allowed');
    delete process.env.INTAFACED_SANCTIONS_REGIONS;
    expect(countryListUnset()).toBe(true);
    expect(codeOf({ country: 'DE' })).toBe('identity.screening_unset');
  });
});

describe('J-identity-01 #9: the blocked region says why, and the US-person question is answered by the person', () => {
  const refusal = (over: Partial<SignUpDetails>): SignUpError => {
    try {
      assertEligible(DEPS, input(over), NOW);
    } catch (e) {
      if (e instanceof SignUpError) return e;
      throw e;
    }
    throw new Error('allowed');
  };

  it('a blocked province or territory is refused with its own reason, by either authority', () => {
    expect(refusal({ country: 'CA', subdivision: 'CA-ON' })).toMatchObject({
      code: 'identity.region_blocked',
      message: 'Ontario, Canada is not served at launch.',
    });
    expect(refusal({ country: 'UA', subdivision: 'UA-43' })).toMatchObject({
      code: 'identity.region_blocked',
      message: 'TEST fixture subdivision row',
    });
  });

  it('a US person is refused from their own answer, wherever they live, where the US is blocked', () => {
    const us = refusal({ country: 'DE', usPerson: true });
    expect(us.code).toBe('identity.us_person_blocked');
    expect(us.message).toBe(
      'We cannot open accounts for US persons (US citizens, green-card holders and US residents, wherever they live). The United States is not served at launch.',
    );
    expect(refusal({ country: 'CA', subdivision: 'CA-QC', usPerson: true }).code).toBe('identity.us_person_blocked');
    expect(codeOf({ country: 'DE', usPerson: false })).toBe('allowed');
  });

  it('an unanswered US-person question is refused, never taken as no', () => {
    expect(codeOf({ country: 'DE', usPerson: undefined })).toBe('identity.us_person_unanswered');
    expect(codeOf({ country: 'DE', usPerson: 'no' as unknown as boolean })).toBe('identity.us_person_unanswered');
  });

  it('a blank list refuses before the US-person question is read', () => {
    delete process.env.INTAFACED_SANCTIONS_REGIONS;
    expect(codeOf({ country: 'DE', usPerson: undefined })).toBe('identity.screening_unset');
    expect(codeOf({ country: 'DE', usPerson: true })).toBe('identity.screening_unset');
  });
});

describe("the owner's sign-up off switch covers a country's subdivisions", () => {
  it('refuses a residence or nationality given as a subdivision of a closed country', () => {
    const deps = { minAgeYears: 18, closedCountries: ['CA', 'DE'] };
    const code = (over: Partial<SignUpDetails>): string => {
      try {
        assertEligible(deps, input(over), NOW);
        return 'allowed';
      } catch (e) {
        if (e instanceof SignUpError) return e.code;
        throw e;
      }
    };
    expect(code({ country: 'CA', subdivision: 'CA-QC' })).toBe('identity.region_blocked');
    expect(code({ country: 'FR', nationality: 'DE-BY' })).toBe('identity.region_blocked');
    expect(code({ country: 'FR', nationality: 'GB' })).toBe('allowed');
  });
});
