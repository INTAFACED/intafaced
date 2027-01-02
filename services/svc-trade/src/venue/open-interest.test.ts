import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, VenueRefusalError, type UserVenue } from '@intafaced/venue-contracts';
import { openInterestProcedure } from './open-interest.js';
import { TestVenueDoor } from './test-venue-door.testkit.js';
import { UserVenueRouter } from './venue-router.js';

const edgeContext = createEdgeContext({ secret: 'an-open-interest-test-edge-secret-long!', serviceName: 'svc-trade' });
let kit: TestVenueDoor;
beforeEach(async () => {
  kit = await TestVenueDoor.start();
});
afterEach(() => kit.stop());

function asked(openInterestChanges?: UserVenue['openInterestChanges']) {
  const connect = async (): Promise<UserVenue> =>
    new Proxy(await kit.connect(), {
      get: (target, prop) => (prop === 'openInterestChanges' ? openInterestChanges : Reflect.get(target, prop)),
    });
  const door = kit.door({ connect });
  const doors = new UserVenueRouter({ doors: [door], store: kit.store, now: () => new Date(kit.clock) });
  // Nobody is signed in: a visitor's desk has a scanner too.
  const app = router({ openInterest: openInterestProcedure(doors) }).createCaller(edgeContext({ headers: {}, id: 'req-open-interest' }));
  return { door, ask: (...hours: number[]) => app.openInterest({ hours }) };
}

// Catches: a span under the hours of another, a market we don't list told of, a time that arrives as text, and "unknown" told to an alert as "no change".
it('tells every span with the time it really counts from, and one market for whoever acts on it', async () => {
  const from = (hours: number) => new Date(kit.clock - Math.min(hours, 6) * 3_600_000);
  const { door, ask } = asked(async (hours) =>
    decodeVenueWire(
      JSON.parse(
        JSON.stringify(
          encodeVenueWire({
            venueId: 'x',
            asOf: new Date(kit.clock),
            value: ['ETH-PERP', 'NOT-LISTED'].map((symbol) => ({
              symbol,
              since: from(hours),
              change: parseAmount(hours === 1 ? '-0.0125' : '0.5'),
              markPrice: parseAmount('3000.5'),
            })),
          }),
        ),
      ),
    ),
  );
  expect(await ask(1, 24)).toEqual({
    kept: true,
    asOf: new Date(kit.clock).toISOString(),
    spans: [
      { hours: 1, markets: { 'ETH-PERP': { from: from(1).toISOString(), change: '-0.0125', mark: '3000.5' } } },
      { hours: 24, markets: { 'ETH-PERP': { from: from(6).toISOString(), change: '0.5', mark: '3000.5' } } },
    ],
  });
  expect(await door.openInterestChange('ETH-PERP', 1)).toMatchObject({
    known: true,
    value: { change: parseAmount('-0.0125'), since: from(1) },
  });
  expect(await door.openInterestChange('BTC-USDC', 1)).toEqual({ known: false });
});

// Catches: an exchange that notes none, or one that is away, answered with an error or with a change of zero.
it('says that nobody notes it, and that nothing is known while the exchange is away', async () => {
  const none = { kept: false, asOf: null, spans: [] };
  const refuses = (code: 'not_offered' | 'venue_down') => async () =>
    Promise.reject(new VenueRefusalError({ venueId: 'x', code, detail: 'no' }));
  expect(await asked().ask(1)).toEqual(none);
  expect(await asked(refuses('not_offered')).ask(1)).toEqual(none);
  expect(await asked(refuses('venue_down')).ask(1)).toMatchObject({ kept: true, spans: [{ hours: 1, markets: {} }] });
  expect(await asked(refuses('venue_down')).door.openInterestChange('ETH-PERP', 1)).toEqual({ known: false });
});
