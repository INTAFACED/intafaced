import { venueMarketStateSchema } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { perpFactsOf } from './perp-facts.js';

// Catches: a public list of markets that the app refuses as a whole, because the coming funding in it isn't what the contract says.
it('says the coming funding as the exchange does, below zero too, and null where nobody could read it', () => {
  const perp = { kind: 'perpetual', maxLeverageBps: 400_000, mark: { known: false } } as const;
  const { funding } = perpFactsOf({
    ...perp,
    funding: {
      known: true,
      value: { rate: parseAmount('-0.0000125'), intervalSeconds: 3_600, nextFundingAt: new Date('2026-12-26T16:00:00Z') },
    },
  });
  expect(venueMarketStateSchema.shape.funding.parse(funding)).toEqual({
    rate: '-0.0000125',
    intervalSeconds: 3_600,
    nextFundingAt: '2026-12-26T16:00:00.000Z',
  });
  expect(perpFactsOf({ ...perp, funding: { known: false, unread: true } }).funding).toBeNull();
});
