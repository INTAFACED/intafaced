import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import type { Entry } from './select';
import { MarketsList } from './MarketsList';
import { RoomTable } from './RoomTable';

const EMPTY = { status: 'empty' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => EMPTY })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = { rest: () => new Promise(() => undefined) };

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

const entry = (base: string, orderable: boolean): Entry => ({
  market: {
    symbol: `${base}-USDC`,
    base,
    quote: 'USDC',
    orderable,
    tickSize: '0.0001',
    lotSize: '0.01',
    minAmount: null,
    listedAt: null,
  },
  ticker: undefined,
});

const list = (entries: Entry[]) =>
  renderToStaticMarkup(
    <TestSessionProvider value={{ userId: null, api: sessionApi }}>
      <MarketsList
        entries={entries}
        mode="simple"
        density="comfortable"
        sort={null}
        onSortChange={() => {}}
        favorite={() => ({ signInHref: '/login' })}
        signedIn={false}
        loading={false}
        empty="No markets"
        label="Markets"
      />
    </TestSessionProvider>,
  );

const desktop = (entries: Entry[]) =>
  renderToStaticMarkup(
    <TestSessionProvider value={{ userId: null, api: sessionApi }}>
      <RoomTable
        entries={entries}
        sort={null}
        onSort={() => {}}
        favorite={() => ({ signInHref: '/login' })}
        signedIn={false}
        statuses={null}
        loading={false}
        empty="No markets"
        chosen={null}
        onChoose={() => {}}
        facts={null}
        complete
      />
    </TestSessionProvider>,
  );

// Catches: the list drawing the venue's own prefix ("xyz:GOLD"), or dropping it where two listings would read the same.
it('names a venue-listed market without its prefix unless another reads the same', () => {
  const perp = (base: string, readsLikeAnother = false): Entry => ({
    ...entry(base, true),
    perp: { maxLeverage: null, funding1h: null, openInterest: null },
    readsLikeAnother,
  });
  const names = (entries: Entry[]) => [...list(entries).matchAll(/data-testid="mkt-name__ticker">([^<]*)</g)].map((found) => found[1]);
  expect(names([perp('xyz:TSLA'), perp('xyz:GOLD', true), perp('GOLD')])).toEqual(['TSLA', 'xyz:GOLD', 'GOLD']);
});

describe('the paused note on the markets list', () => {
  it('is not on the page when no listed market is paused', () => {
    const html = list([entry('PURR', true)]);
    expect(html).toContain('data-symbol="PURR-USDC"');
    expect(html).not.toContain('Orders are paused on this market');
  });
});

describe('J-cex-spot-14 #1', () => {
  it('a market past its delisting date names it, with the date, and its button says it is being delisted', () => {
    const delisted: Entry = {
      ...entry('BTC', false),
      market: { ...entry('BTC', false).market, listing: 'delisted', delistsAt: '2025-12-05T10:00:00.000Z' },
    };
    const html = list([entry('PURR', true), delisted]);
    const row = html.slice(html.indexOf('data-symbol="BTC-USDC"'));
    expect(row).toContain('data-listing="delisted"');
    expect(row).toContain('Delisting');
    expect(row).toContain('No new orders since 5 Dec 2025; open orders can still be cancelled');
    expect(row).toContain('title="This market is being delisted"');
    expect(html).not.toContain('Orders are paused on this market');
  });
});

// Catches: a price nobody can trade at drawn like a live one, with nothing saying how old it is (#16535); no type or lint sees that.
it.each([
  ['phone', list],
  ['desktop', desktop],
])('on the %s a market that takes no orders says when its price last traded, and an open one does not', (_, draw) => {
  const priced = (base: string, orderable: boolean, lastAt: string | null): Entry => ({
    ...entry(base, orderable),
    ticker: {
      symbol: `${base}-USDC`,
      last: '6100',
      lastAt,
      bid: null,
      ask: null,
      open24h: null,
      high24h: null,
      low24h: null,
      change24h: null,
      changePct24h: null,
      baseVolume24h: null,
      quoteVolume24h: null,
      windowStart: null,
      source: 'server',
    },
  });
  const age = (e: Entry) => /data-testid="mkt-price-age"[^>]*>([^<]*)</.exec(draw([e]))?.[1];
  expect(age(priced('BTC', false, '2025-11-27T10:00:00.000Z'))).toBe('Last trade 27 Nov 2025');
  expect(age(priced('BTC', false, null))).toBe('Price time unknown');
  expect(age(priced('BTC', true, '2025-11-27T10:00:00.000Z'))).toBeUndefined();
});

// Catches: the signed-out star saying "Log in" while the top bar on the same page says "Sign in"; copy is free text, so no type or lint sees two words for one act.
it('the signed-out star says Sign in, as the top bar does', () => {
  const html = list([entry('BTC', true)]);
  expect(html).toContain('aria-label="Sign in to star BTC"');
  expect(html).not.toMatch(/Log in/);
});
