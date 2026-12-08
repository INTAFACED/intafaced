import type { BuilderAccountReport } from './venues.js';

/**
 * The TEST venues' own records for the capital monitor (J-ops-console-24 #1), on their own with no runtime import, so the
 * journey test compares the page with these very figures (`apps/customer/tests/real-app/J-ops-console-24.pw.mjs`).
 * `test-venue.ts` serves them; every figure is TEST.
 */
export interface TestVenueRecord {
  readonly venueId: string;
  readonly displayName: string;
  readonly balance: { readonly assetId: string; readonly amount: string };
  readonly minimum: BuilderAccountReport['minimum'];
}

/** The TEST venues' own records. Every figure is TEST: they stand in for a venue on the test stack only. */
export const TEST_VENUE_RECORDS: readonly TestVenueRecord[] = Object.freeze([
  {
    venueId: 'test-perp',
    displayName: 'Perpetuals venue',
    balance: { assetId: 'USDC', amount: '125.5' },
    minimum: { status: 'published', assetId: 'USDC', amount: '100' },
  },
  {
    venueId: 'test-spot',
    displayName: 'Spot venue',
    balance: { assetId: 'USDC', amount: '0.25' },
    minimum: { status: 'not_published' },
  },
]);
