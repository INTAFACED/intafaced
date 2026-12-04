// @vitest-environment happy-dom
import { mockState, host, render, perps, blotter, tabTo } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../../../features/trade/venue-api';
import { savePreferences } from '../../../../shared/preferences';

// #13356: a market order (immediate or cancel) of 0.001 that filled 0.0007 showed "Filled" in Recent orders, with
// nothing saying 0.0003 was never bought. Its status names the part not filled; an order filled whole stays "Filled".
describe('An order filled only in part in Recent orders', () => {
  const row = (order: Partial<VenueOrder>) => ({
    order: { ...mockState.orders[0]!, ...order } as VenueOrder,
    placedAt: '2026-12-05T08:00:00Z',
  });
  const status = (root: Element | null, id: string) =>
    root?.querySelector<HTMLElement>(`tr[data-client-order-id="${id}"] td[data-cell="status"]`)?.textContent ?? null;
  const part = { type: 'market', timeInForce: 'IOC', amount: '0.001', filled: '0.0007', remaining: '0' } as const;

  it('says how much did not fill, on the desk’s panel and in History, whether the venue calls it filled or cancelled', () => {
    mockState.recent = [
      row({ ...part, venueClientOrderId: '0xa1', status: 'filled' }),
      row({ ...part, venueClientOrderId: '0xa2', status: 'canceled', remaining: '0.0003' }),
      row({ ...part, venueClientOrderId: '0xa3', status: 'filled', filled: '0.001' }),
    ];
    mockState.orders = [];
    render(perps());
    const panel = host.querySelector('[data-testid="perps-recent-orders"]');
    expect(status(panel, '0xa1')).toBe('Part filled: 0.0003 not filled, cancelled');
    expect(status(panel, '0xa2')).toBe('Part filled: 0.0003 not filled, cancelled');
    expect(status(panel, '0xa3')).toBe('Filled');
    tabTo('History');
    const history = blotter().querySelector('[data-testid="venue-recent-orders"]');
    expect(status(history, '0xa1')).toBe('Part filled: 0.0003 not filled, cancelled');
  });

  it('hides the unfilled size in privacy mode', () => {
    mockState.recent = [row({ ...part, venueClientOrderId: '0xa1', status: 'filled' })];
    render(perps());
    act(() => savePreferences({ hideBalances: true }));
    const text = status(host.querySelector('[data-testid="perps-recent-orders"]'), '0xa1');
    expect(text).toMatch(/^Part filled: .+ not filled, cancelled$/);
    expect(text).not.toContain('0.0003');
  });
});
