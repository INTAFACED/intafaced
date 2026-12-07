/**
 * A price alert can name a market the venue door lists. It is checked against svc-trade's public venue list when it is
 * made, marked from svc-trade's public venue prices (never our own ticker), and every call carries its typed market unchanged.
 */

import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { NotifyService } from '../notify-service.js';
import { createNotifyRouter } from '../router.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertLimitError, AlertService, NOTIFY_VENUE_MARKETS_UNAVAILABLE } from './service.js';
import { AlertValidationError, MemoryAlertStore } from './store.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
import type { MarkQuote, MarkSource } from './types.js';
import { createVenueHttpMarkSource, type VenueListing, type VenueMarkSource } from './venue-http-mark.js';

const NOW = new Date('2026-12-01T03:00:00.000Z');

/** Our own ticker: it quotes every symbol at 1, so an alert marked from it by mistake would never cross 100. */
const ourMarks: MarkSource = { kind: 'live', quote: async (_m, at) => ({ kind: 'ok', price: '1', at: at ?? NOW }) };

/** A stubbed venue: which symbols it lists, and the mark it quotes for each (absent: unavailable). */
function stubVenue(listed: readonly string[] | 'unreadable', prices: Record<string, string> = {}): VenueMarkSource & { quotes: number } {
  const venue = {
    kind: 'live' as const,
    quotes: 0,
    async listing(symbol: string): Promise<VenueListing> {
      if (listed === 'unreadable') return 'unavailable';
      return listed.includes(symbol) ? 'listed' : 'unlisted';
    },
    async quote(symbol: string, at?: Date): Promise<MarkQuote> {
      venue.quotes += 1;
      const price = prices[symbol];
      return price === undefined
        ? { kind: 'unavailable', reason: 'refused', detail: `venue tickers carry no row for ${symbol}` }
        : { kind: 'ok', price, at: at ?? NOW };
    },
  };
  return venue;
}

function rig(venue: VenueMarkSource) {
  const notifyStore = new MemoryNotifyStore();
  const notify = new NotifyService(notifyStore, { fanoutEnabled: true });
  const store = new MemoryAlertStore();
  const alerts = new AlertService(store, ourMarks, notify, undefined, TEST_ALERT_LIMITS);
  alerts.attachVenueMarks(venue);
  return { alerts, notifyStore, store };
}

const venueAlert = { userId: 'u1', marketId: 'BTC-PERP', marketKind: 'venue' as const, direction: 'above' as const, targetPrice: '100' };

describe('a price alert on a venue market', () => {
  it('a create on a symbol the venue lists stores it as a venue market', async () => {
    const { alerts, store } = rig(stubVenue(['BTC-PERP']));
    const row = await alerts.create(venueAlert, NOW);
    expect(row).toMatchObject({ marketId: 'BTC-PERP', marketKind: 'venue', status: 'active', kind: 'price' });
    expect(await store.activeMarkets('venue')).toEqual(['BTC-PERP']);
    // It is not one of our markets: our sweep list does not carry it.
    expect(await store.activeMarkets()).toEqual([]);
  });

  it('an unlisted venue symbol is refused and nothing is stored', async () => {
    const { alerts } = rig(stubVenue(['BTC-PERP']));
    const refused = alerts.create({ ...venueAlert, marketId: 'DOGE-PERP' }, NOW);
    await expect(refused).rejects.toBeInstanceOf(AlertValidationError);
    await expect(refused).rejects.toMatchObject({ code: 'alert.venue_market_unlisted' });
    expect(await alerts.list('u1')).toEqual([]);
  });

  it('a venue list that cannot be read refuses by name, never stores the alert unchecked', async () => {
    const { alerts } = rig(stubVenue('unreadable'));
    const refused = alerts.create(venueAlert, NOW);
    await expect(refused).rejects.toBeInstanceOf(AlertLimitError);
    await expect(refused).rejects.toMatchObject({ code: NOTIFY_VENUE_MARKETS_UNAVAILABLE });
    expect(await alerts.list('u1')).toEqual([]);
  });

  it('only a price alert may name a venue market', async () => {
    const { alerts } = rig(stubVenue(['BTC-PERP']));
    await expect(alerts.create({ ...venueAlert, kind: 'funding' }, NOW)).rejects.toMatchObject({ code: 'alert.invalid_market' });
  });

  it('a sweep where the stubbed venue price crosses the target fires the alert once', async () => {
    const venue = stubVenue(['BTC-PERP'], { 'BTC-PERP': '100.5' });
    const { alerts, notifyStore } = rig(venue);
    await alerts.create(venueAlert, NOW);

    const first = await alerts.evaluateDueAlerts(NOW);
    expect(first).toEqual({ markets: 1, fired: 1, held: 0, refused: 0, refusals: {} });
    expect(venue.quotes).toBe(1);
    expect((await alerts.list('u1'))[0]).toMatchObject({ status: 'fired', marketKind: 'venue' });
    expect(await notifyStore.unreadCount('u1')).toBe(1);

    const second = await alerts.evaluateDueAlerts(NOW);
    expect(second).toEqual({ markets: 0, fired: 0, held: 0, refused: 0, refusals: {} });
    expect(await notifyStore.unreadCount('u1')).toBe(1);
  });

  it('an unavailable venue price leaves the alert active and unfired, and never falls back to our own ticker', async () => {
    const venue = stubVenue(['BTC-PERP'], {});
    const { alerts, notifyStore } = rig(venue);
    await alerts.create({ ...venueAlert, direction: 'below', targetPrice: '50' }, NOW);

    // Our own ticker quotes 1, below 50: had the alert been marked from it, it would fire here.
    const report = await alerts.evaluateDueAlerts(NOW);
    expect(report).toMatchObject({ markets: 1, fired: 0, held: 0, refused: 1, refusals: { 'alert.price_unavailable': 1 } });
    expect((await alerts.list('u1'))[0]).toMatchObject({ status: 'active', firedAt: null });
    expect(await notifyStore.unreadCount('u1')).toBe(0);
  });

  it('a venue alert and our alert with the same text are each marked from their own source', async () => {
    const venue = stubVenue(['BTC-PERP'], { 'BTC-PERP': '100.5' });
    const { alerts } = rig(venue);
    const onVenue = await alerts.create(venueAlert, NOW);
    const ours = await alerts.create({ userId: 'u1', marketId: 'BTC-PERP', direction: 'above', targetPrice: '100' }, NOW);
    const report = await alerts.evaluateDueAlerts(NOW);
    expect(report).toMatchObject({ markets: 2, fired: 1, held: 1 });
    const rows = new Map((await alerts.list('u1')).map((r) => [r.id, r]));
    expect(rows.get(onVenue.id)!.status).toBe('fired');
    expect(rows.get(ours.id)!.status).toBe('active');
  });
});

describe('svc-trade public venue reads (createVenueHttpMarkSource)', () => {
  function venueHttp(routes: Record<string, { status: number; body: unknown }>) {
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL) => {
      const path = String(url).replace('http://trade', '');
      calls.push(path);
      const r = routes[path];
      if (!r) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { source: createVenueHttpMarkSource({ baseUrl: 'http://trade/', fetchImpl }), calls };
  }
  const states = {
    status: 200,
    body: {
      venueId: 'v',
      value: {
        markets: [
          { symbol: 'BTC-PERP', kind: 'perpetual' },
          { symbol: 'ETH/USDC', kind: 'spot' },
        ],
      },
    },
  };
  const tickers = (asOf: string) => ({
    status: 200,
    body: {
      venueId: 'v',
      asOf,
      value: {
        'BTC-PERP': { symbol: 'BTC-PERP', bid: null, ask: null, last: null, mark: '97000.5' },
        'ETH/USDC': { symbol: 'ETH/USDC', bid: '3000', ask: '3001', last: '2999' },
      },
    },
  });

  it('lists from the public market states, and a symbol it does not name is unlisted', async () => {
    const { source, calls } = venueHttp({ '/api/v1/venue/market-states': states });
    expect(await source.listing('BTC-PERP')).toBe('listed');
    expect(await source.listing('DOGE-PERP')).toBe('unlisted');
    expect(calls).toEqual(['/api/v1/venue/market-states']);
  });

  it('a door that is off is no answer, never "unlisted"', async () => {
    const { source } = venueHttp({
      '/api/v1/venue/market-states': { status: 404, body: { intafacedCode: 'trade.user_venue_off' } },
    });
    expect(await source.listing('BTC-PERP')).toBe('unavailable');
  });

  it("marks a perpetual from the venue's own mark, a spot market from mid of the book, and each side from that field alone", async () => {
    const { source } = venueHttp({ '/api/v1/venue/tickers': tickers(NOW.toISOString()) });
    expect(await source.quote('BTC-PERP', NOW)).toEqual({ kind: 'ok', price: '97000.5', at: NOW });
    expect(await source.quote('ETH/USDC', NOW)).toEqual({ kind: 'ok', price: '3000.5', at: NOW });
    const book = await source.quoteBook!('BTC-PERP', ['bid', 'last'], NOW);
    expect(book.mark).toMatchObject({ kind: 'ok', price: '97000.5' });
    expect(book.sides.get('bid')).toMatchObject({ kind: 'unavailable', detail: 'notify.price_source_unavailable' });
    const spot = await source.quoteBook!('ETH/USDC', ['ask'], NOW);
    expect(spot.sides.get('ask')).toMatchObject({ kind: 'ok', price: '3001' });
  });

  it('no row, a down venue or an old price is unavailable, never an invented one', async () => {
    const fresh = venueHttp({ '/api/v1/venue/tickers': tickers(NOW.toISOString()) });
    expect(await fresh.source.quote('SOL-PERP', NOW)).toMatchObject({ kind: 'unavailable' });
    const down = venueHttp({ '/api/v1/venue/tickers': { status: 502, body: {} } });
    expect(await down.source.quote('BTC-PERP', NOW)).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    const old = venueHttp({ '/api/v1/venue/tickers': tickers(new Date(NOW.getTime() - 3_600_000).toISOString()) });
    expect(await old.source.quote('BTC-PERP', NOW)).toMatchObject({ kind: 'unavailable', reason: 'stale' });
  });
});

describe('the wire carries the typed market', () => {
  const SECRET = 'a-notify-venue-market-test-edge-secret';
  const USER = '11111111-1111-4111-8111-111111111111';
  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });
  function signed() {
    const raw = encodePrincipal({
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['notify:read', 'notify:write'],
      tier: 'none',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    } as Principal);
    return edgeContext({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-venue-market',
    });
  }

  it('create, list, update, pause and delete carry the venue reference unchanged; our markets read as before', async () => {
    const { alerts } = rig(stubVenue(['BTC-PERP'], { 'BTC-PERP': '90' }));
    const caller = createNotifyRouter(new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true }), alerts).createCaller(signed());
    const market = { kind: 'venue', symbol: 'BTC-PERP' } as const;

    const created = await caller.notify.createAlert({ market, direction: 'above', targetPrice: '100' });
    expect(created.alert).toMatchObject({ market, marketId: 'BTC-PERP' });
    expect(created.evaluation).toEqual({ markSource: 'live', canFire: true, code: null });
    const ours = await caller.notify.createAlert({ marketId: 'BTC-USD', direction: 'above', targetPrice: '100' });
    expect(ours.alert.market).toEqual({ kind: 'ours', marketId: 'BTC-USD' });

    const listed = await caller.notify.alerts({ limit: 20 });
    expect(listed.items.find((a) => a.id === created.alert.id)!.market).toEqual(market);
    const updated = await caller.notify.updateAlert({ id: created.alert.id, targetPrice: '110' });
    expect(updated.alert).toMatchObject({ market, targetPrice: '110' });
    const paused = await caller.notify.setAlertActive({ id: created.alert.id, active: false });
    expect(paused.alert).toMatchObject({ market, status: 'stopped' });
    const resumed = await caller.notify.setAlertActive({ id: created.alert.id, active: true });
    expect(resumed.alert).toMatchObject({ market, status: 'active' });
    expect(await caller.notify.deleteAlert({ id: created.alert.id })).toEqual({ deleted: true });

    await expect(
      caller.notify.createAlert({ market: { kind: 'venue', symbol: 'DOGE-PERP' }, direction: 'above', targetPrice: '1' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('alert.venue_market_unlisted') });
  });
});
