// @vitest-environment happy-dom
import { mockState, host, render, perps, tabTo, HALF_WIDE, openRecentOrders, screenWide } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../../venue-api';
import { savePreferences } from '../../../../../shared/preferences';

describe('Place again in the desk’s Recent orders', () => {
  const recent = () => host.querySelector<HTMLElement>('[data-testid="perps-recent-orders"], [data-testid="venue-recent-orders"]');
  const open = () => {
    screenWide(HALF_WIDE);
    render(perps());
    openRecentOrders();
  };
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
    open();
    expect(market()).toBe('BTC-PERP');
    const key = again('0xc0ffee')!;
    expect(key.textContent).toBe('Place again');
    expect(key.getAttribute('aria-label')).toBe('Place again: Sell 0.25 ETH-PERP');
    mockState.venueCalls.length = 0;
    await act(async () => key.click());
    expect(market()).toBe('ETH-PERP');
    expect(box('perps-ticket-size').value).toBe('0.25');
    expect(box('perps-ticket-price').value).toBe('3100.5');
    expect(reviewKey()?.textContent).toBe('Review short');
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
    open();
    mockState.venueCalls.length = 0;
    await act(async () => again('0xfeed')!.click());
    expect(market()).toBe('BTC-PERP');
    expect(box('perps-ticket-size').value).toBe('0.03');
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
    open();
    for (const id of ['0x01', '0x02', '0x03', '0x04', '0x05', '0x06', '0x07']) expect(again(id), id).toBeNull();
    expect(again('0x08')).not.toBeNull();
  });

  // Catches: a laptop, where the orders fold into the positions, losing the only key that puts a finished order back.
  it('on a laptop stands in History, and in privacy mode names the row without its size', () => {
    mockState.recent = [row({ venueClientOrderId: '0xc0ffee', status: 'canceled' })];
    render(perps());
    tabTo('History');
    act(() => savePreferences({ hideBalances: true }));
    expect(again('0xc0ffee')!.getAttribute('aria-label')).toBe('Place again: Buy BTC-PERP');
  });
});
