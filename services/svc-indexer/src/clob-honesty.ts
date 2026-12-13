import { clobHonestySchema, type ClobHonesty } from '@intafaced/contracts/indexer-procedures';

export const INDEXER_CLOB_FIXTURE_NOT_LIVE = 'indexer.clob_fixture_not_live' as const;

export const DEV_VENUE_ADDRESS = '0x0116686E2291dbd5e317F47faDBFb43B599786Ef';
export const ZERO_VENUE_ADDRESS = '0x0000000000000000000000000000000000000000';
export const PUBLISHED_VENUE_ADDRESS = '0x78fbe21605d9424efdd6b2fddc4e846e8c746a4b';

export { clobHonestySchema, type ClobHonesty };

export function clobHonesty(venue?: string | null): ClobHonesty {
  const v = (venue ?? '').trim().toLowerCase();
  if (!v || v === ZERO_VENUE_ADDRESS.toLowerCase()) {
    return { live: false, kind: 'unset', reserves: false };
  }
  if (v === DEV_VENUE_ADDRESS.toLowerCase()) {
    return { live: false, kind: 'fixture', reserves: false };
  }
  if (v === PUBLISHED_VENUE_ADDRESS.toLowerCase()) {
    return { live: true, kind: 'sovereign-venue', reserves: false };
  }
  return { live: false, kind: 'unpublished', reserves: false };
}

export function clobFixtureRefusesLiveClaim(opts: { readonly claimLiveClob: boolean; readonly venue?: string | null }): boolean {
  return opts.claimLiveClob && clobHonesty(opts.venue).kind === 'fixture';
}
