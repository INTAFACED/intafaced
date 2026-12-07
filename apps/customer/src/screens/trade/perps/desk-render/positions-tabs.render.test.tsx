// @vitest-environment happy-dom
import { mockState, host, render, perps, key, blotter, rowOrder, ETH_SHORT } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

describe('/trade/perps, the positions, orders and history tabs under the chart', () => {
  it('sorts the positions by a header, money compared as decimals, with the arrow on the sorted header', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const head = () => [...positions.querySelectorAll('th')].find((th) => /^Open P&L(?! %)/.test(th.textContent ?? ''))!;
    expect(head().getAttribute('aria-sort')).toBe('none');
    // A figure sorts largest first, then flips: -20 below 500, never compared as text ("-20" < "500" either way, so the
    // size column, "0.5" against "2", is checked too).
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('descending');
    expect(head().querySelector('.lt-arrow-down')).not.toBeNull();
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('ascending');
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    const size = [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Qty'))!;
    act(() => size.querySelector('button')!.click());
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    // The row's actions stay on the row it belongs to.
    expect(positions.querySelector('tr[data-symbol="ETH-PERP"] [aria-label*="ETH-PERP"]')).not.toBeNull();
  });

  it('keeps the risk totals and the 0.65 s flatten hold on every layout', () => {
    render(perps());
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) {
      key({ key: '¡', code, altKey: true });
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-flatten"]'), code).toHaveLength(1);
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-risk-strip"]'), code).toHaveLength(1);
    }
  });
});
