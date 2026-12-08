import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { CHART_TEMPLATES_NAMESPACE } from '@intafaced/contracts/chart-templates-preferences';
import { DESK_LAYOUTS_NAMESPACE } from '@intafaced/contracts/desk-layouts-preferences';
import { DESK_SETTINGS_NAMESPACE } from '@intafaced/contracts/desk-settings-preferences';
import { IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { ACCOUNT_DISPLAY_NAMESPACE } from '@intafaced/contracts/identity-preferences-procedures';
import { UI_VIEW_NAMESPACE } from '@intafaced/contracts/ui-view-preferences';
import { createEmbeddedWalletApi } from '../features/protocol/embedded-wallet/embedded-wallet-api';
import { listNotifications, unreadCount, inboxPolicy } from '../screens/notifications/notify-api';
import { createApiClient } from '../shared/api';
import { venueApi } from '../features/trade/venue-api';
import { openingMarket, primeOpeningReads, resetOpeningReadsForTest } from './early-reads';

/** A client on a fake network that counts each address it is sent, under its own token so no other test's reads meet it. */
function counted(token: string, body: (url: string) => unknown = () => ({ ok: true })) {
  const sent: string[] = [];
  const api = createApiClient({
    token: () => token,
    fetch: async (url) => {
      sent.push(String(url));
      return new Response(JSON.stringify(body(String(url))));
    },
  });
  return { api, sent };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetOpeningReadsForTest();
});

describe('early reads (shared/api.ts prime)', () => {
  it('gives a primed answer to the first identical read only; the next one goes to the service', async () => {
    const { api, sent } = counted('t-once', () => ({ n: 1 }));
    void api.prime({ path: '/venue/status' });
    expect(await api.rest('/venue/status', z.object({ n: z.number() }))).toEqual({ ok: true, data: { n: 1 } });
    expect(sent).toEqual(['/api/v1/venue/status']);
    await api.rest('/venue/status', z.unknown());
    expect(sent).toHaveLength(2);
  });

  it('keeps a primed answer to the token it was sent with', async () => {
    const a = counted('t-a');
    void a.api.prime({ path: '/time' });
    const b = createApiClient({ token: () => 't-b', fetch: async () => new Response('{}') });
    await b.rest('/time', z.unknown());
    await a.api.rest('/time', z.unknown());
    expect(a.sent).toEqual(['/api/v1/time']);
  });

  it('sends again when the primed answer aged past ten seconds or failed', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const { api, sent } = counted('t-aged');
    void api.prime({ path: '/venue/tickers' });
    now.mockReturnValue(11_001);
    await api.rest('/venue/tickers', z.unknown());
    expect(sent).toHaveLength(2);

    const failing = createApiClient({
      token: () => 't-failed',
      fetch: vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(new Response('{"n":2}')),
    });
    void failing.prime({ path: '/venue/tickers' });
    expect(await failing.rest('/venue/tickers', z.object({ n: z.number() }))).toEqual({ ok: true, data: { n: 2 } });
  });

  it('answers a caller that stops waiting as stopped, without waiting for the primed read', async () => {
    let release!: (r: Response) => void;
    const api = createApiClient({ token: () => 't-abort', fetch: () => new Promise<Response>((resolve) => (release = resolve)) });
    void api.prime({ path: '/venue/markets' });
    const stop = new AbortController();
    const read = api.rest('/venue/markets', z.unknown(), { signal: stop.signal });
    stop.abort();
    expect(await read).toMatchObject({ ok: false, reason: 'aborted' });
    release(new Response('{}'));
  });
});

describe('the desk opening reads (app/early-reads.ts)', () => {
  const listing = {
    asOf: '2026-12-08T00:00:00.000Z',
    value: [
      { symbol: 'BTC/USDC', kind: 'spot' },
      { symbol: 'ETH-PERP', kind: 'perpetual' },
      { symbol: 'BTC-PERP', kind: 'perpetual' },
    ],
  };

  it('opens on the market the address names when listed, else the first perpetual', () => {
    expect(openingMarket(listing, 'BTC-PERP')).toBe('BTC-PERP');
    expect(openingMarket(listing, 'DOGE-PERP')).toBe('ETH-PERP');
    expect(openingMarket(listing, null)).toBe('ETH-PERP');
    expect(openingMarket(null, null)).toBeNull();
  });

  it("sends each read at the address the desk's own parts read it at, so none of them goes out twice", async () => {
    const { api, sent } = counted('t-desk', (url) => (url.startsWith('/api/v1/venue/markets') ? listing : {}));
    primeOpeningReads(api, { pathname: '/trade/futures', search: '?symbol=BTC-PERP' });
    await vi.waitFor(() => expect(sent).toHaveLength(24));
    const primed = sent.length;
    const venue = venueApi(api);
    await Promise.all([
      venue.status(),
      venue.markets(),
      venue.bestPrices('BTC-PERP'),
      venue.book('BTC-PERP', 10),
      venue.trades('BTC-PERP', 30),
      venue.candles('BTC-PERP', '5m', 240),
      api.call(BANK_BUSINESS_LIST, { limit: 50 }),
      ...[DESK_SETTINGS_NAMESPACE, DESK_LAYOUTS_NAMESPACE, CHART_TEMPLATES_NAMESPACE, WATCHLISTS_NAMESPACE].map((namespace) =>
        api.call(IDENTITY_PREFERENCES_GET, { namespace }),
      ),
      api.call(NOTIFY_ALERTS, { limit: 100 }),
      createEmbeddedWalletApi(api).status(),
      listNotifications(api, { limit: 10, unreadOnly: true }),
      unreadCount(api),
      inboxPolicy(api),
      api.call(IDENTITY_KYC_STATUS, { limit: 1 }),
      api.call(IDENTITY_PREFERENCES_GET, { namespace: UI_VIEW_NAMESPACE }),
      api.call(IDENTITY_PREFERENCES_GET, { namespace: ACCOUNT_DISPLAY_NAMESPACE }),
      api.rest('/charts/owner-values', z.unknown()),
      api.rest('/venue/chart-markets', z.unknown()),
      api.rest('/venue/tickers', z.unknown()),
      api.rest('/venue/market-states', z.unknown()),
      api.rest('/time', z.unknown()),
    ]);
    expect(sent).toHaveLength(primed);
    expect(new Set(sent).size).toBe(primed);
  });

  it('sends nothing on any other page, and only once a page', async () => {
    const home = counted('t-home');
    primeOpeningReads(home.api, { pathname: '/home', search: '' });
    const desk = counted('t-twice');
    primeOpeningReads(desk.api, { pathname: '/trade/futures', search: '' });
    primeOpeningReads(desk.api, { pathname: '/trade/futures', search: '' });
    await vi.waitFor(() => expect(desk.sent).toHaveLength(20));
    expect(home.sent).toEqual([]);
  });
});
