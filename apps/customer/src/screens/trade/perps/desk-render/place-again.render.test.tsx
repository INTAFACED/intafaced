// @vitest-environment happy-dom
import { mockState, host, render, perps, blotter, tabTo } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../../../features/trade/venue-api';
import { savePreferences } from '../../../../shared/preferences';

// Place again: a finished plain order of the person's own, back in the ticket with its side, size and limit
// price; never sent, and never on an order the ticket could not place the same way, nor in History's record.
describe('Place again in the desk’s Recent orders', () => {
  const recent = () => host.querySelector<HTMLElement>('[data-testid="perps-recent-orders"]');
  const again = (id: string) =>
    recent()?.querySelector<HTMLButtonElement>(`tr[data-client-order-id="${id}"] td[data-cell="again"] button`) ?? null;
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const box = (testId: string) => ticket().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
  const reviewKey = () =>
    [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => /^Review (long|short)$/.test(b.textContent ?? ''));
  const row = (order: Partial<VenueOrder>, placedAt = '2026-11-24T10:00:00Z') => ({
    order: { ...mockState.orders[0]!, ...order } as VenueOrder,
    placedAt,
  });

  const market = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;

  it('fills the ticket with a cancelled limit order’s market, side, size and price and opens its review; nothing is sent', async () => {
    mockState.recent = [
      row({ symbol: 'ETH-PERP', venueClientOrderId: '0xc0ffee', side: 'sell', amount: '0.25', price: '3100.5', status: 'canceled' }),
    ];
    render(perps());
    expect(market()).toBe('BTC-PERP');
    const key = again('0xc0ffee')!;
    expect(key.textContent).toBe('Place again');
    // Named for its row, so a list of them is told apart by ear.
    expect(key.getAttribute('aria-label')).toBe('Place again: Sell 0.25 ETH-PERP');
    mockState.venueCalls.length = 0;
    await act(async () => key.click());
    expect(market()).toBe('ETH-PERP');
    expect(box('perps-ticket-size').value).toBe('0.25');
    expect(box('perps-ticket-price').value).toBe('3100.5');
    expect(reviewKey()?.textContent).toBe('Review short');
    // The ticket's own review was asked for, as for any limit order typed in; no order was placed or signed.
    expect(mockState.venueCalls).toEqual(['preview']);
  });

  it('puts a filled market order back as a market order at a fresh price bound, without opening a review', async () => {
    mockState.recent = [
      row({
        venueClientOrderId: '0xfeed',
        type: 'market',
        timeInForce: 'IOC',
        amount: '0.03',
        price: '61000',
        filled: '0.03',
        status: 'filled',
      }),
    ];
    render(perps());
    mockState.venueCalls.length = 0;
    await act(async () => again('0xfeed')!.click());
    expect(market()).toBe('BTC-PERP');
    expect(box('perps-ticket-size').value).toBe('0.03');
    // A market order at the price bound the ticket reads now (none read here): the old slippage bound is never carried over.
    expect(ticket().querySelector('[data-testid="venue-order-types"] [role="combobox"]')?.textContent).toContain('Market');
    expect(box('perps-ticket-price').value).toBe('');
    expect(reviewKey()?.textContent).toBe('Review long');
    expect(mockState.venueCalls).toEqual([]);
  });

  it('gives no Place again to an order still open, a reduce-only, trigger, stop or liquidation order, or one on an unlisted market', () => {
    mockState.recent = [
      row({ venueClientOrderId: '0x01', status: 'open' }),
      row({ venueClientOrderId: '0x02', status: 'partially_filled' }),
      row({ venueClientOrderId: '0x03', status: 'canceled', reduceOnly: true }),
      row({
        venueClientOrderId: '0x04',
        status: 'canceled',
        trigger: { price: '50000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
      }),
      row({ venueClientOrderId: '0x05', status: 'canceled', type: 'stop_limit' }),
      row({ venueClientOrderId: '0x06', status: 'filled', origin: 'liquidation' }),
      row({ venueClientOrderId: '0x07', status: 'canceled', symbol: 'NOTLISTED-PERP' }),
      row({ venueClientOrderId: '0x08', status: 'expired', origin: 'user' }),
    ];
    render(perps());
    for (const id of ['0x01', '0x02', '0x03', '0x04', '0x05', '0x06', '0x07']) expect(again(id), id).toBeNull();
    // The one finished plain order of the person's own has it.
    expect(again('0x08')).not.toBeNull();
  });

  it('in privacy mode names the row without its size', () => {
    mockState.recent = [row({ venueClientOrderId: '0xc0ffee', status: 'canceled' })];
    render(perps());
    act(() => savePreferences({ hideBalances: true }));
    expect(again('0xc0ffee')!.getAttribute('aria-label')).toBe('Place again: Buy BTC-PERP');
  });

  it('is no part of History’s record of the same orders', () => {
    mockState.recent = [row({ venueClientOrderId: '0xc0ffee', status: 'canceled' })];
    mockState.orders = [];
    render(perps());
    expect(again('0xc0ffee')).not.toBeNull();
    tabTo('History');
    const history = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    expect(history.querySelector('tr[data-client-order-id="0xc0ffee"]')).not.toBeNull();
    expect(history.querySelector('td[data-cell="again"], button[aria-label^="Place again"]')).toBeNull();
  });
});
