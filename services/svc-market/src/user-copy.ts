/**
 * User-visible copy for `svc-market` listing / vendor / commerce doors.
 *
 * Every string a client reads from a refuse or status path goes through
 * `@intafaced/i18n`. Mode is `prod` on purpose: a missing key must not throw
 * on a live purchase refuse, and must not invent English — `tUnsafe` renders
 * the dotted key name, which is greppable and not blank.
 *
 * Catalog keys that already exist on tip are aliased from market error codes.
 * Codes with no catalog row stay the code itself until T-008 / catalog owners
 * add copy. House commission bps is never invented here.
 */
import { createTranslator } from '@intafaced/i18n';

const translator = createTranslator('en', undefined, { mode: 'prod', onMissing: () => undefined });

const CATALOG_ALIAS: Readonly<Record<string, string>> = {
  'market.insufficient_funds': 'error.insufficientFunds',
  'market.listing_not_found': 'error.notFound',
  'market.vendor_not_found': 'error.notFound',
};

export function userCopy(key: string, params: Readonly<Record<string, string | number | bigint>> = {}): string {
  return translator.tUnsafe(CATALOG_ALIAS[key] ?? key, params);
}
