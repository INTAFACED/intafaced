import { describe, expect, it } from 'vitest';
import { answersOf, isAbout } from './stays';

const MINE = '0x43f0c1d2e3b4a5968778695a4b3c2d1e0f102132';
const THEIRS = '0x1111222233334444555566667777888899990000';

// The words a question can be made of. Every combination of them is asked below, so a new address or a new way to write one can't slip past an example.
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const PATHS = [
  ...['public-book', 'public-marks/stream', 'tickers', 'market-states', 'fees'].map((x) => `/api/v1/venue/${x}`),
  ...['orders', 'positions', 'prepare', 'submit', 'status', 'leverage-change', 'something-new', 'public-book/../orders', 'tickers/'].map(
    (x) => `/api/v1/venue/${x}`,
  ),
  ...['venueAction.read', 'market.list', 'accountCopy.look', 'orders.place', 'venueAction%2Eread'].map((x) => `/api/trade/trpc/${x}`),
  '/api/v1/ledger/balances',
  '/api/identity/trpc/me',
  '/somewhere/else',
];
const WAYS = [MINE, MINE.toUpperCase().replace('0X', '0x'), `%30x${MINE.slice(2)}`, encodeURIComponent(JSON.stringify({ address: MINE }))];
const ENDS = ['', '?symbol=BTC-PERP', `?address=${THEIRS}`, ...WAYS.map((x) => `?address=${x}`)];
const BODIES = [null, '{}', JSON.stringify({ address: THEIRS }), JSON.stringify({ from: MINE, orders: [{ symbol: 'BTC-PERP' }] })];
const all = METHODS.flatMap((method) =>
  PATHS.flatMap((path) => ENDS.flatMap((end) => BODIES.map((body) => ({ method, url: path + end, body })))),
);

describe('what may leave the page of somebody who isn’t signed in', () => {
  // Catches: the browser's own account reaching our service, however it is written, by any address and any method.
  it('is never a question that names the account of this browser', () => {
    const named = all.filter((q) => WAYS.some((x) => q.url.includes(x)) || q.body?.includes(MINE));
    expect(named.length).toBeGreaterThan(1000);
    expect(named.filter((q) => !isAbout(q, MINE))).toEqual([]);
    expect(named.filter((q) => answersOf(q, MINE) === 'our service')).toEqual([]);
  });

  // Catches: an order, a permission or any other change of a trading account going out, also at an address that doesn't exist yet.
  it('is, of trading, only what everybody may read', () => {
    const out = all.filter((q) => /^\/api\/(v1\/venue|trade)\//.test(q.url) && answersOf(q, MINE) === 'our service');
    expect(out.filter((q) => q.method !== 'GET')).toEqual([]);
    expect(new Set(out.map((q) => q.url.split('?')[0]))).toEqual(
      new Set([
        ...['public-book', 'public-marks/stream', 'tickers', 'market-states', 'fees'].map((x) => `/api/v1/venue/${x}`),
        ...['market.list', 'accountCopy.look', 'orders.place'].map((x) => `/api/trade/trpc/${x}`),
      ]),
    );
  });

  // Catches: the market going dark for a visitor, and somebody's own public address that can't be read any more.
  it('still is the market, and the reading of a public address', async () => {
    const { ACCOUNT_LOOK_READ } = await import('@intafaced/contracts/trade-account-copy-procedures');
    expect(answersOf({ method: 'GET', url: '/api/v1/venue/public-book?symbol=BTC-PERP', body: null }, MINE)).toBe('our service');
    const look = { method: 'POST', url: `/api/trade/trpc/${ACCOUNT_LOOK_READ.path}`, body: JSON.stringify({ address: THEIRS }) };
    expect(answersOf(look, MINE)).toBe('our service');
    expect(answersOf({ ...look, body: JSON.stringify({ address: MINE }) }, MINE)).toBe('here');
  });

  // Catches: "Try a recorded session" answering every visitor "This account lives in this browser alone." (27 Dec 2026).
  it('still is the recorded hour that everybody may play', async () => {
    const { REPLAY_LOOKUP, REPLAY_RUN, REPLAY_SCENARIO } = await import('@intafaced/contracts/trade-replay-procedures');
    for (const { path, access } of [REPLAY_SCENARIO, REPLAY_LOOKUP, REPLAY_RUN]) {
      expect(access).toEqual({ caller: 'public' });
      const plays = { method: 'POST', url: `/api/trade/trpc/${path}`, body: '{"visitor":"v"}' };
      expect(answersOf(plays, MINE)).toBe('our service');
      expect(answersOf({ ...plays, body: JSON.stringify({ address: MINE }) }, MINE)).toBe('here');
    }
  });
});
