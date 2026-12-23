// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { withOwnRates } from './own-rates';

const venue = { markets: [] as VenueMarket[] };

beforeAll(async () => {
  venue.markets = (await recordedVenueAccount('J-derivatives-03-hl-venue')).markets;
});

describe('each perpetual is priced with its own terms (#16590)', () => {
  // Catches: the account's crypto rate filled in on a stock or a metal, or on a market whose terms never came; each is a plausible fee.
  it('Tesla a fifth and gold twice the account’s rate; terms that aren’t known leave no fee', () => {
    const own = { makerFeeBps: { known: true, value: '-0.2' }, takerFeeBps: { known: true, value: '4.5' } } as const;
    const none = { known: false } as const;
    const priced = (feeTerms: VenueMarket['feeTerms']) => {
      const [m] = withOwnRates([{ ...venue.markets[0]!, makerFeeBps: none, takerFeeBps: none, feeTerms }], own);
      return [m!.takerFeeBps, m!.makerFeeBps].map((r) => (r.known ? r.value : 'unknown'));
    };
    expect(priced({ known: true, value: { feeTimes: '0.2', rebateTimes: '0.1' } })).toEqual(['0.9', '-0.02']);
    expect(priced({ known: true, value: { feeTimes: '2', rebateTimes: '1' } })).toEqual(['9', '-0.2']);
    expect(priced(none)).toEqual(['unknown', 'unknown']);
    expect(priced(undefined)).toEqual(['unknown', 'unknown']);
  });
});
