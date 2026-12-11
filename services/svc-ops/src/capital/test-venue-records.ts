import type { BuilderAccountReport } from './venues.js';

export interface TestVenueRecord {
  readonly venueId: string;
  readonly displayName: string;
  readonly balance: { readonly assetId: string; readonly amount: string };
  readonly minimum: BuilderAccountReport['minimum'];
}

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
