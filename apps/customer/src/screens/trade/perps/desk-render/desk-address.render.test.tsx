// @vitest-environment happy-dom
import { mockState, host, root, render, today, perps, typeInto, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '..';
import { betaHides, betaRoomList } from '../../../../app/beta-volt';
import { findRoom, resolveAlias, rooms } from '../../../../app/navigation';
import { tabSpecs } from '../../../../app/menus';
import betaScreens from '../../../../app/beta-screens.json';

describe('/trade/perps, the new perp desk', () => {
  it('gates on the venue door as /trade/futures: a skeleton while it is read, an honest refusal when it is off', () => {
    mockState.mode = { mode: 'checking' };
    render(perps());
    expect(host.querySelector('[data-palette="lime-a"] [role="status"][aria-busy="true"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBeNull();
    act(() => root!.unmount());
    mockState.mode = { mode: 'off' };
    setRoot(createRoot(host));
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    act(() => root!.render(perps()));
    expect(host.querySelector('[data-state="refused"]')?.textContent).toContain('Perpetuals trade on your own venue account');
    // Back to the address they are on: the beta hides /trade/perps.
    expect(host.querySelector('a[href^="/login"]')?.getAttribute('href')).toBe('/login?redirect=%2Ftrade%2Ffutures%3Fsymbol%3DETH-PERP');
    history.replaceState(null, '', '/');
    // No house desk: neither the venue ticket nor today's own-book desk.
    expect(host.querySelector('[data-testid="venue-ticket"], [data-screen="futures"]')).toBeNull();
  });

  // The market chosen in Markets is the page's address, so a reload reopens it.
  it('keeps the market chosen in Markets in the address, and a reload reopens it', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    render(atAddress());
    expect(ticketMarket()).toBe('ETH-PERP');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!;
    act(() => tile.click());
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value).toBe('BTC-PERP');
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
    // A reload: the desk drawn afresh from the address.
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
  });

  it('a market chosen in Markets shows on the chart at the interval the chart already has (#12227)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    render(<PerpsScreen path={location.pathname} search={location.search} params={{}} />);
    const interval = () => host.querySelector<HTMLElement>('[data-testid="perps-chart"] [data-testid="perps-chart-interval"]')!;
    act(() => interval().click());
    act(() => document.querySelector<HTMLElement>('[data-testid="perps-chart-interval-1h"]')!.click());
    expect(interval().textContent).toContain('1h');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!;
    mockState.reads.length = 0;
    act(() => tile.click());
    expect(host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value).toBe('BTC-PERP');
    expect(interval().textContent).toContain('1h');
    expect(mockState.reads).toContain('venue-candles:BTC-PERP:1h');
    expect(mockState.reads.filter((key) => key.startsWith('venue-candles:BTC-PERP:15m'))).toEqual([]);
  });

  // Back to the bare address is the default market, as a reload of that address draws it.
  it('Back to the bare /trade/perps address moves the chart and ticket back to the default market', () => {
    history.replaceState(null, '', '/trade/perps');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    const chartMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value;
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="ETH-PERP "]')!;
    act(() => tile.click());
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=ETH-PERP');
    act(() => root!.render(atAddress()));
    expect(ticketMarket()).toBe('ETH-PERP');
    // Back: the router draws the same desk at the earlier, bare address.
    history.replaceState(null, '', '/trade/perps');
    act(() => root!.render(atAddress()));
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(chartMarket()).toBe('BTC-PERP');
    // A reload of that address draws the same market.
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(chartMarket()).toBe('BTC-PERP');
  });

  // The market on screen gone from the venue's list is said, never swapped silently for another.
  it('a market the venue stops listing is named, the desk shows another, the address is put right and what was typed for it goes (#12925)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    mockState.positions = [
      ...mockState.positions,
      { ...mockState.positions[0]!, symbol: 'ETH-PERP', entryPrice: '3000', markPrice: '3000' },
    ];
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    const box = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="venue-ticket"] [data-testid="${testId}"]`)!;
    const notice = () => host.querySelector('[data-testid="venue-market-unlisted"]');
    render(atAddress());
    expect(ticketMarket()).toBe('ETH-PERP');
    expect(notice()).toBeNull();
    typeInto(box('perps-ticket-size'), '0.2');
    expect(box('perps-ticket-size').value).toBe('0.2');

    mockState.markets = mockState.markets.filter((m) => m.symbol !== 'ETH-PERP');
    act(() => root!.render(atAddress()));
    expect(notice()?.textContent).toContain('ETH-PERP isn’t listed now. Showing BTC-PERP.');
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
    expect(box('perps-ticket-size').value).toBe('');
    expect(host.querySelector('[data-testid="venue-market-unlisted-position"]')?.textContent).toBe('Your ETH-PERP position');
    // The router draws the address the desk put right: the notice stays until a market is picked.
    act(() => root!.render(atAddress()));
    expect(notice()?.textContent).toContain('ETH-PERP isn’t listed now.');
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="SOL-PERP "]')!.click());
    expect(ticketMarket()).toBe('SOL-PERP');
    expect(notice()).toBeNull();
  });

  it('an old link to a market that is not listed says so and puts the address right (#12925)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=DOGE-PERP');
    render(<PerpsScreen path={location.pathname} search={location.search} params={{}} />);
    expect(host.querySelector('[data-testid="venue-market-unlisted"]')?.textContent).toContain(
      'DOGE-PERP isn’t listed now. Showing BTC-PERP.',
    );
    expect(host.querySelector('[data-testid="venue-market-unlisted-position"]')).toBeNull();
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
  });

  // The beta walk (#13503): Markets, its cards, the top search and a chart's Trade this market all link to
  // `/trade/futures/<the venue's symbol>`, and the router writes that symbol in capitals; the desk opened on BTC-PERP for
  // every market whose venue symbol has a small letter. Each kind Markets lists: a crypto perpetual, one whose coin keeps
  // a small letter (kPEPE), a stock and a commodity a HIP-3 deployer lists (`xyz:`).
  it.each(['ETH-PERP', 'kPEPE-PERP', 'xyz:TSLA-PERP', 'xyz:GOLD-PERP'])(
    'a link to %s opens the desk, its chart and its ticket on that market, never another (#13503)',
    (symbol) => {
      const like = mockState.markets[0]!;
      mockState.markets = [
        ...mockState.markets,
        ...['kPEPE-PERP', 'xyz:TSLA-PERP', 'xyz:GOLD-PERP'].map((s) => ({ ...like, symbol: s, baseAsset: s.split('-')[0]! })),
      ];
      // The address the router opens for the link Markets draws (`entryTarget`), as `resolveAlias` writes it.
      const link = `/trade/futures/${encodeURIComponent(symbol)}`;
      const room = findRoom(link)!;
      const opened = resolveAlias(room, link)!;
      expect(opened).toBe(`/trade/futures?symbol=${encodeURIComponent(symbol.toUpperCase())}`);
      history.replaceState(null, '', opened);
      const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
      render(atAddress());
      const ticketMarket = host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
      const chartMarket = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value;
      expect(ticketMarket).toBe(symbol);
      expect(chartMarket).toBe(symbol);
      expect(host.querySelector('[data-testid="venue-market-unlisted"]')).toBeNull();
      // The address names it as the venue does, so a reload, a shared link and Back open it too.
      expect(new URLSearchParams(location.search).get('symbol')).toBe(symbol);
      act(() => root!.unmount());
      setRoot(null);
      render(atAddress());
      expect(host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value).toBe(symbol);
    },
  );

  it('an address two markets match only in case opens neither: it says the market is not listed (#13503)', () => {
    const like = mockState.markets[0]!;
    mockState.markets = [...mockState.markets, { ...like, symbol: 'xyz:TSLA-PERP' }, { ...like, symbol: 'XYZ:tsla-PERP' }];
    history.replaceState(null, '', '/trade/perps?symbol=XYZ:TSLA-PERP');
    render(<PerpsScreen path={location.pathname} search={location.search} params={{}} />);
    expect(host.querySelector('[data-testid="venue-market-unlisted"]')?.textContent).toContain(
      'XYZ:TSLA-PERP isn’t listed now. Showing BTC-PERP.',
    );
  });

  // Past its age limit the markets read has no data; the desk stays, its live figures go and the failure shows.
  it('a markets read gone stale keeps the desk and what is typed, with the mark price gone and the silence named (#12925)', () => {
    mockState.markets = mockState.markets.map((m) => ({ ...m, mark: { known: true, value: '61234.5' } }));
    render(today());
    const size = () =>
      host.querySelector<HTMLInputElement>('[data-testid="venue-ticket"] input[name="size"], [data-testid="venue-ticket"] input')!;
    typeInto(size(), '0.3');
    expect(host.textContent).toContain('61,234.5');
    mockState.marketsStale = true;
    act(() => root!.render(today()));
    expect(host.querySelector('[data-testid="venue-ticket"]')).not.toBeNull();
    expect(size().value).toBe('0.3');
    expect(host.textContent).not.toContain('61,234.5');
    expect(host.querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('hasn’t answered for a while');
  });

  it('the book’s "As of" carries its date when it is not today’s (#12925)', () => {
    mockState.bookAsOf = '2026-11-24T04:35:24Z';
    render(perps());
    expect(host.querySelector('[data-testid="perps-book-as-of"]')?.textContent).toMatch(/24 Nov 2026/);
  });

  it('is hidden from the beta build and from every menu', () => {
    expect(findRoom('/trade/perps')?.screen).toBe('trade/perps');
    expect(betaHides('/trade/perps', betaRoomList(betaScreens.rooms, rooms))).toBe(true);
    const links = (['simple', 'pro'] as const).flatMap((mode) =>
      [true, false].flatMap((signedIn) => tabSpecs(mode, signedIn).flatMap((tab) => [tab.href, ...tab.items.map((item) => item.href)])),
    );
    expect(links.filter((href) => href.startsWith('/trade/perps'))).toEqual([]);
  });
});
