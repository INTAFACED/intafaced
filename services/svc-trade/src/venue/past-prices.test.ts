import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, pastPricesOf, VenueRefusalError, type UserVenue } from '@intafaced/venue-contracts';
import { pastPricesProcedure } from './past-prices.js';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import { UserVenueRouter } from './venue-router.js';

const SECRET = 'a-past-prices-test-edge-secret-long!';
const DAY = 86_400_000;
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

let kit: TestVenueDoor;
beforeEach(async () => {
  kit = await TestVenueDoor.start();
});
afterEach(() => kit.stop());

function signedIn() {
  const raw = encodePrincipal(kit.principal);
  const sig = signPrincipalHeader(raw, SECRET, 'SG');
  const headers = { 'x-intafaced-principal': raw, 'x-intafaced-principal-sig': sig, 'x-intafaced-region': 'SG' };
  return edgeContext({ headers, id: 'req-past-prices' });
}
/** The exchange with a few of its reads answered another way. */
const withReads = async (reads: Partial<UserVenue>): Promise<UserVenue> =>
  new Proxy(await kit.connect(), { get: (target, prop) => Reflect.get(reads, prop) ?? Reflect.get(target, prop) });
function asked(connect?: () => Promise<UserVenue>) {
  const door = kit.door(connect ? { connect } : {});
  const doors = new UserVenueRouter({ doors: [door], store: kit.store, now: () => new Date(kit.clock) });
  const app = router({ pastPrices: pastPricesProcedure(doors) }).createCaller(signedIn());
  return { door, ask: () => app.pastPrices({ symbols: ['ETH-PERP', 'BTC-USDC', 'NOT-LISTED'], every: '1d', count: 5 }) };
}

// Catches: a price of the past under another market or at another time, and a market we don't list told of here.
it('says of each market what its own candles say, also when the exchange tells of one market at a time', async () => {
  const buy = (key: string) => kit.onVenue(ethPerp(key, { type: 'market', timeInForce: 'IOC', price: parseAmount('3100') }));
  // signed in before the days go by: a sign-in ends sooner
  const { door, ask } = asked();
  await buy('order:past:first');
  kit.setClock(kit.clock + 3 * DAY);
  await buy('order:past:second');

  const { markets } = await ask();
  expect(Object.keys(markets).sort()).toEqual(['BTC-USDC', 'ETH-PERP']);
  expect(markets['BTC-USDC']).toMatchObject({ at: '', open: '', close: '' });
  const { from, at, open, high, low, close } = markets['ETH-PERP']!;
  const { value } = await door.marketCandles({ symbol: 'ETH-PERP', interval: '1d', limit: 5 });
  expect(at).toBe('0 3');
  expect(value.map((one) => one.openAt.getTime() - Date.parse(from))).toEqual([0, 3 * DAY]);
  const own = (of: 'openPrice' | 'highPrice' | 'lowPrice' | 'closePrice') => value.map((one) => formatAmount(one[of])).join(' ');
  expect([open, high, low, close]).toEqual([own('openPrice'), own('highPrice'), own('lowPrice'), own('closePrice')]);
});

// Catches: every market's past gone because one of them can't be read right now, or a market without a price told as if it had none.
it('leaves out a market that can’t be read, and asks the exchange once where it tells of all', async () => {
  const away = new VenueRefusalError({ venueId: 'x', code: 'venue_down', detail: 'away' });
  const candles: UserVenue['candles'] = async (symbol, ...rest) => {
    if (symbol === 'BTC-USDC') throw away;
    return (await kit.connect()).candles!(symbol, ...rest);
  };
  expect(Object.keys((await asked(() => withReads({ candles })).ask()).markets)).toEqual(['ETH-PERP']);

  // one that never answers doesn't keep the others
  const silent: UserVenue['candles'] = async (symbol, ...rest) =>
    symbol === 'BTC-USDC' ? new Promise(() => undefined) : (await kit.connect()).candles!(symbol, ...rest);
  expect(Object.keys((await asked(() => withReads({ candles: silent })).ask()).markets)).toEqual(['ETH-PERP']);

  let questions = 0;
  const day = Date.parse('2026-12-10T00:00:00Z');
  const pastPrices: UserVenue['pastPrices'] = async (symbols, every) => {
    questions += 1;
    const bar = { openMs: day, open: '1.5', high: '2', low: '1', close: '1.25' };
    const told = {
      venueId: 'x',
      asOf: new Date(kit.clock),
      reportedAt: new Date(day + 3_600_000),
      value: symbols.map((symbol) => pastPricesOf(symbol, every, [bar])),
    };
    // As it comes from an exchange that runs elsewhere: a time that stays text there made every answer an error.
    return decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(told))));
  };
  const { markets, asOf } = await asked(() =>
    withReads({ pastPrices, candles: async () => Promise.reject(new Error('asked one by one')) }),
  ).ask();
  expect(markets['ETH-PERP']).toEqual({ from: '2026-12-10T00:00:00.000Z', at: '0', open: '1.5', high: '2', low: '1', close: '1.25' });
  expect([Object.keys(markets).length, questions]).toEqual([2, 1]);
  // whoever counts with the last close hears until when it is known, not when somebody asked
  expect(asOf).toBe('2026-12-10T01:00:00.000Z');

  const gone: UserVenue['pastPrices'] = async () => Promise.reject(away);
  expect((await asked(() => withReads({ pastPrices: gone })).ask()).markets).toEqual({});
});

// Catches: a chart opened before sign-in waiting for a refill that the signed-in chart already knows how to show.
it('shows saved candles at their actual time only on an open chart and keeps bounded history strict', async () => {
  const read = { symbol: 'ETH-PERP', interval: '1h', limit: 200 } as const;
  const held = new Date(kit.clock - 600_000);
  const { door } = asked(() =>
    withReads({
      candles: async (_, __, query) => {
        if (typeof query === 'number' || !query.soFar) throw new Error('waiting for history');
        return { venueId: 'practice', asOf: new Date(kit.clock), reportedAt: held, value: [] };
      },
    }),
  );
  await expect(door.chartCandles(read)).resolves.toMatchObject({ asOf: held, reportedAt: held, catchingUp: true, depth: 720 });
  await expect(door.marketCandles({ ...read, soFar: true })).resolves.toMatchObject({ asOf: held, catchingUp: true });
  await expect(door.chartCandles({ ...read, since: held })).rejects.toThrow('waiting for history');
  await expect(door.chartCandles({ ...read, openBefore: held })).rejects.toThrow('waiting for history');
  await expect(door.marketCandles(read)).rejects.toThrow('waiting for history');
});
