import { describe, expect, it } from 'vitest';
import {
  UnscreenedJurisdictionError,
  assertScreeningConfigured,
  checkAccess,
  checkCitizenship,
  hasSubdivisionRows,
} from './jurisdiction.js';
import {
  SANCTIONED_LIST_ROWS,
  SANCTIONED_ROWS_SOURCE_SIGNED,
  SANCTIONED_ROWS_SOURCE_UNSIGNED,
  UNSIGNED_SANCTIONS_ROWS_ENV,
  configuredScreeningList,
  envScreeningList,
  sanctionedRowsSigned,
  screeningListFromRows,
  type SanctionedRow,
} from './screening.js';

const ROWS_LIST = screeningListFromRows();
const PRODUCTION_LIKE = ['prod', 'staging', undefined, '', 'production', 'DEV'] as const;

describe('the rows', () => {
  it('ship unsigned: no agent fills a signature', () => {
    expect(SANCTIONED_LIST_ROWS.every((r) => r.signature === null)).toBe(true);
    expect(sanctionedRowsSigned()).toBe(false);
  });
});

describe('which list a process screens with', () => {
  it.each(PRODUCTION_LIKE)('a production-like boot (APP_ENV=%j) refuses while the rows are unsigned and no env list is set', (appEnv) => {
    expect(configuredScreeningList({ APP_ENV: appEnv }).declaration).toBe('unset');
    expect(() => assertScreeningConfigured({ APP_ENV: appEnv })).toThrow(UnscreenedJurisdictionError);
    const d = checkAccess({
      module: 'dex',
      plane: 'protocol',
      region: 'GB',
      kycTier: 'none',
      screening: configuredScreeningList({ APP_ENV: appEnv }),
    });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('denied.screening_unconfigured');
  });

  it('one unsigned row, or a blank signature field, leaves the set unsigned', () => {
    const sig = { signedBy: 'TEST signer', signedAt: '2026-01-01T00:00:00Z', record: 'TEST record' };
    const allButOne: SanctionedRow[] = SANCTIONED_LIST_ROWS.map((r, i) => ({ ...r, signature: i === 0 ? null : sig }));
    expect(configuredScreeningList({ APP_ENV: 'prod' }, allButOne).declaration).toBe('unset');
    const blank: SanctionedRow[] = SANCTIONED_LIST_ROWS.map((r) => ({ ...r, signature: { ...sig, signedBy: '  ' } }));
    expect(configuredScreeningList({ APP_ENV: 'prod' }, blank).declaration).toBe('unset');
    expect(sanctionedRowsSigned([])).toBe(false);
  });

  it('INTAFACED_UNSIGNED_SANCTIONS_ROWS=off keeps dev/test unset, and never touches production or signed rows', () => {
    for (const appEnv of ['dev', 'test']) {
      expect(configuredScreeningList({ APP_ENV: appEnv, [UNSIGNED_SANCTIONS_ROWS_ENV]: ' OFF ' }).declaration, appEnv).toBe('unset');
      expect(() => assertScreeningConfigured({ APP_ENV: appEnv, [UNSIGNED_SANCTIONS_ROWS_ENV]: 'off' })).not.toThrow();
    }
    expect(configuredScreeningList({ APP_ENV: 'test', [UNSIGNED_SANCTIONS_ROWS_ENV]: 'on' }).source).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);
    expect(configuredScreeningList({ APP_ENV: 'prod', [UNSIGNED_SANCTIONS_ROWS_ENV]: 'off' }).declaration).toBe('unset');
    const signed: SanctionedRow[] = SANCTIONED_LIST_ROWS.map((r) => ({
      ...r,
      signature: { signedBy: 'TEST signer', signedAt: '2026-01-01T00:00:00Z', record: 'TEST record' },
    }));
    expect(configuredScreeningList({ APP_ENV: 'test', [UNSIGNED_SANCTIONS_ROWS_ENV]: 'off' }, signed).source).toBe(
      SANCTIONED_ROWS_SOURCE_SIGNED,
    );
    expect(envScreeningList({ APP_ENV: 'test', [UNSIGNED_SANCTIONS_ROWS_ENV]: 'off' }).declaration).toBe('unset');
    expect(envScreeningList({ APP_ENV: 'test' }).source).toBe(SANCTIONED_ROWS_SOURCE_UNSIGNED);
  });
});

describe('residence and citizenship read the same rows', () => {
  it('a listed subdivision covers only itself: the rest of Ukraine, and Ukraine as a whole, are served', () => {
    for (const region of ['UA-43', 'UA-40', 'UA-14', 'UA-09', 'UA-65', 'UA-23']) {
      expect(checkAccess({ module: 'pay', plane: 'fiat', region, kycTier: 'full', screening: ROWS_LIST, business: [] }).code, region).toBe(
        'denied.region_blocked',
      );
    }
    for (const region of ['UA', 'UA-30', 'UA-46']) {
      expect(
        checkAccess({ module: 'pay', plane: 'fiat', region, kycTier: 'full', screening: ROWS_LIST, business: [] }).allowed,
        region,
      ).toBe(true);
    }
    expect(checkCitizenship({ citizenship: 'UA', screening: ROWS_LIST }).allowed).toBe(true);
    expect(checkCitizenship({ citizenship: 'UA-30', screening: ROWS_LIST }).allowed).toBe(true);
    expect(hasSubdivisionRows('UA', ROWS_LIST, [])).toBe(true);
  });
});
