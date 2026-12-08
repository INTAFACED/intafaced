// @vitest-environment happy-dom
// The desk's Account and Recent orders panels while the venue's rate limit holds reads: the venue is up, the read
// waits a few seconds. Each panel keeps its last figures (or stays loading on a first load) and reads again by itself; it
// never says the venue is down, nor names the venue's own reads. The venue's answers are the recorded run's, read from this
// browser by the desk's own reader through the real adapter, with every read answered 429 while the limit holds.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { RECORDED_OWNER, recordedVenueFetch } from '../../../shared/recorded-venue.testkit';
import { venueApi, type VenueUp } from '../../../features/trade/venue-api';
import { DeskViewProvider } from '../futures/desk-view';
import { RecentOrders } from '../futures/VenueBlotter';
import { AccountInfo } from './DeskAccount';

// The browser's reader (venue-api.ts loads it on first use) is loaded first: these tests run on a fake clock.
await import('../../../features/trade/venue/wallet-reads');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue (testnet)', proofLevel: 'partner-sandbox' },
  test: true,
  label: 'TEST',
  chainId: 421614,
  builder: null,
  walletReads: { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: [] },
};

const net = vi.hoisted(() => ({ limited: false, sent: [] as string[], held: 0 }));
const door = vi.hoisted(() => ({ venue: null as unknown }));

vi.mock('../../../app/location', () => ({ navigate: () => undefined, useLocation: () => '/trade/perps' }));
vi.mock('../../../features/trade/venue/public-reads', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/public-reads')>()),
  useUnverified: () => false,
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => door.venue,
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-04T12:00:00Z') });
  net.limited = false;
  net.sent = [];
  net.held = 0;
  // The venue's read endpoint: the recorded run's answers, or 429 while its limit holds.
  const replay = recordedVenueFetch('J-derivatives-01-hl-venue');
  vi.stubGlobal(
    'fetch',
    async (input: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
      const type = String((JSON.parse(init.body) as { type?: unknown }).type);
      net.sent.push(type);
      if (net.limited) {
        net.held += 1;
        return new Response('null', { status: 429 });
      }
      const answer = await replay(input, init);
      return new Response(await answer.text(), { status: answer.status });
    },
  );
  // The door answers its status (naming the venue's read endpoint) and the person's own order labels (none).
  const api = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return Response.json(STATUS);
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: [], types: [] } } });
      return Response.json({ code: 'NotFound', message: `TEST: ${path} is not asked here` }, { status: 404 });
    },
  });
  door.venue = venueApi(api);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const UP: VenueUp = {
  enabled: true,
  available: true,
  venue: { ...STATUS.venue, proofLevel: 'partner-sandbox' },
  chainId: STATUS.chainId,
  builder: null,
  test: true,
  routes: false,
};
const render = () =>
  act(async () =>
    root.render(
      <DeskViewProvider value={{ hideBalances: false }}>
        <section data-testid="account">
          <AccountInfo status={UP} owner={RECORDED_OWNER} />
        </section>
        <section data-testid="recent">
          <RecentOrders
            owner={RECORDED_OWNER}
            fills={null}
            test
            panel={{ venueName: 'TEST venue (testnet)', asset: 'BTC', onTrade: () => undefined }}
          />
        </section>
      </DeskViewProvider>,
    ),
  );
const elapse = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const panel = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const equity = () => host.querySelector<HTMLElement>('[data-testid="perps-account-equity"]')?.textContent ?? null;
const orderRows = () => panel('recent').querySelectorAll('tbody tr').length;
/** The recorded account's equity, as the venue answered it (TEST). */
const EQUITY = '49.94879 USDC';
/** No panel says the venue is down, nor names a read the venue was sent, nor shows a read problem. */
function saysNothingWrong() {
  for (const id of ['account', 'recent']) {
    const text = panel(id).textContent ?? '';
    expect(text).not.toMatch(/is down/);
    expect(text).not.toMatch(/portfolio|historicalOrders|clearinghouseState|not sent|rate limit/);
    expect(panel(id).querySelector('[data-testid="venue-read-problem"]')).toBeNull();
  }
}

describe("the desk's panels while the venue's rate limit holds reads (#13357)", () => {
  it('keep their last figures, say nothing is down, and read again by themselves once the hold ends', async () => {
    await render();
    await elapse(2_000);
    const shown = equity();
    expect(shown).toBe(EQUITY);
    const rows = orderRows();
    expect(rows).toBeGreaterThan(0);

    // The venue's limit holds every read from here: each read the desk makes is answered 429, for as long as it lasts.
    net.limited = true;
    const before = net.held;
    await elapse(14_000);
    expect(net.held).toBeGreaterThan(before);
    expect(equity()).toBe(shown);
    expect(orderRows()).toBe(rows);
    saysNothingWrong();

    // The hold ends: the panels' own next reads go, with no reload, and their figures stand.
    net.limited = false;
    const sentBefore = net.sent.length;
    await elapse(14_000);
    expect(net.sent.length).toBeGreaterThan(sentBefore);
    expect(equity()).toBe(shown);
    expect(orderRows()).toBe(rows);
    saysNothingWrong();
  });

  it('on a first load, stay loading while held, then show the figures by themselves', async () => {
    net.limited = true;
    await render();
    await elapse(25_000);
    expect(net.held).toBeGreaterThan(0);
    expect(equity()).toBe('—');
    expect(host.querySelector('[data-testid="perps-account-today"]')?.textContent).toBe('Reading today’s change…');
    expect(orderRows()).toBe(0);
    saysNothingWrong();

    net.limited = false;
    await elapse(12_000);
    expect(equity()).toBe(EQUITY);
    expect(orderRows()).toBeGreaterThan(0);
    saysNothingWrong();
  });

  it('held past the age a figure may be shown at, the figures go as too old, still never as a venue that is down', async () => {
    await render();
    await elapse(2_000);
    expect(equity()).toBe(EQUITY);
    net.limited = true;
    await elapse(40_000);
    expect(equity()).toBe('—');
    expect(panel('account').querySelector('[data-testid="venue-read-problem"]')?.textContent).toBe(
      'The venue hasn’t answered for a while, so its figures are hidden until it does.',
    );
    for (const id of ['account', 'recent']) expect(panel(id).textContent).not.toMatch(/is down|portfolio|historicalOrders|not sent/);
  });
});
