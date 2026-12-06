// @vitest-environment happy-dom
// When the venue's list of markets can't be read at load, the desk degrades instead of vanishing: its frame, the
// positions and open orders with their Close and Cancel keys stay, with a plain line and Try again, and no new order is
// offered until the list reads.
import { mockState, host, render, perps, press, key, blotter, tabTo } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

/** The venue's public market list as `/venue/market-states` answers it, for the desk's listed perpetuals. */
function publicList() {
  return {
    status: 'ready' as const,
    asOf: 0,
    data: {
      asOf: '2026-11-24T00:00:00Z',
      value: {
        venue: { id: 'hyperliquid', displayName: 'TEST Venue' },
        test: true,
        markets: mockState.markets.map((m) => ({
          symbol: m.symbol,
          kind: m.kind,
          baseAsset: m.baseAsset,
          quoteAsset: m.quoteAsset,
          tickSize: m.tickSize,
          lotSize: m.lotSize,
          status: 'trading' as const,
          session: { known: false as const },
          listing: { opensAt: '2026-01-01T00:00:00Z', delistsAt: null, routing: 'show' as const, open: true, delisted: false },
        })),
      },
    },
  };
}

/** The markets read failing at load with nothing kept, as a timeout says it; counts its Try again presses. */
function marketsFail() {
  const presses = { count: 0 };
  mockState.read = (key) =>
    key === 'venue-markets'
      ? {
          data: null,
          failure: { ok: false, reason: 'unreachable', message: '/markets: no answer within the timeout' },
          reload: () => void (presses.count += 1),
        }
      : undefined;
  return presses;
}

describe('/trade/perps when the list of markets cannot be read at load', () => {
  it('keeps the desk: positions with Close, open orders with Cancel, a plain line and Try again', async () => {
    const tries = marketsFail();
    mockState.publicStates = publicList() as typeof mockState.publicStates;
    render(perps());

    expect(host.querySelector('[data-testid="if-futures"][data-listing="public"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-blotter"]')).not.toBeNull();
    const unread = host.querySelector('[data-testid="venue-markets-unread"]')!;
    expect(unread.textContent).toContain('The list of markets didn’t load. Your positions and open orders are below');

    tabTo('Positions');
    const row = blotter().querySelector('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]')!;
    expect(row).not.toBeNull();
    const close = [...row.querySelectorAll('[data-testid="venue-close"] button')].find((b) => b.textContent?.startsWith('Close'));
    expect(close, 'Close on the BTC-PERP row').toBeDefined();
    expect((close as HTMLButtonElement).disabled).toBe(false);
    expect(row.querySelector('[data-testid="venue-close-unlisted"]')).toBeNull();
    // Close works from the public list's specs: it asks the venue for its preview of the reduce-only close.
    press(close);
    await act(async () => undefined);
    expect(mockState.venueCalls).toContain('preview');

    tabTo('Open orders');
    const order = blotter().querySelector('[data-testid="venue-open-orders"] tr[data-client-order-id="0xabc"]')!;
    expect(order).not.toBeNull();
    const cancel = [...order.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Cancel'));
    expect(cancel, 'Cancel on the BTC-PERP order').toBeDefined();
    expect(cancel!.disabled).toBe(false);

    // No new order is offered on the public list's bare specs: the ticket says it waits.
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBeNull();
    expect(host.querySelector('[data-testid="venue-ticket-waits"]')?.textContent).toContain('New orders wait for the list of markets');

    press(host.querySelector('[data-testid="venue-markets-retry"]'));
    expect(tries.count).toBe(1);
  });

  it('#13801: each key that brings the ticket up says why it waits, in the ticket’s own words, and none fills a ticket', () => {
    marketsFail();
    mockState.publicStates = publicList() as typeof mockState.publicStates;
    render(perps());
    const waits = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket-waits"] p');
    expect(waits()?.textContent).toBe('New orders wait for the list of markets. Try again above.');
    const said = (what: string) => {
      expect(document.activeElement, what).toBe(waits());
      act(() => (document.activeElement as HTMLElement).blur());
    };
    press(host.querySelector('[data-testid="perps-chart-long"]'));
    said('the chart’s Long');
    press(host.querySelector('[data-testid="perps-chart-short"]'));
    said('the chart’s Short');
    press(host.querySelector('[data-testid="perps-book-long"]'));
    said('the book’s Long');
    key({ key: 'b', code: 'KeyB' });
    said('the B key');
    key({ key: 's', code: 'KeyS' });
    said('the S key');
    expect(host.querySelector('[data-testid="venue-ticket"], [data-testid="perps-ticket"] form')).toBeNull();
    // Place again would put a past order in a ticket that takes none: it is not offered.
    expect(host.querySelector('button[aria-label^="Place again"]')).toBeNull();
  });

  it('with the public list unreadable too, still says so with Try again and the gated list', () => {
    const tries = marketsFail();
    mockState.publicStates = { status: 'error', retry: () => undefined };
    render(perps());
    expect(host.querySelector('[data-testid="venue-markets-unread"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-gated-list"]')).not.toBeNull();
    press(host.querySelector('[data-testid="venue-markets-retry"]'));
    expect(tries.count).toBe(1);
  });
});
