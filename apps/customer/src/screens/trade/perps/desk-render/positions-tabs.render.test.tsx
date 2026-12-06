// @vitest-environment happy-dom
import { mockState, host, render, perps, key, blotter, tabTo, rowOrder, ETH_SHORT } from '../testing/desk-render.test-util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

  it('draws each side in the market’s up or down colour, with its word', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const side = (symbol: string) => blotter().querySelector(`tr[data-symbol="${symbol}"] td[data-side]`)!;
    expect(side('BTC-PERP').getAttribute('data-side')).toBe('long');
    expect(side('ETH-PERP').getAttribute('data-side')).toBe('short');
    expect(side('BTC-PERP').textContent).not.toBe('');
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(/td\[data-side='long'\],\s*\.pd-blotter td\[data-side='buy'\] \{\s*color: var\(--lit-up-text\);/);
    expect(css).toMatch(/td\[data-side='short'\],\s*\.pd-blotter td\[data-side='sell'\] \{\s*color: var\(--lit-down-text\);/);
  });

  it('shows an empty tab as one icon, one sentence and one small key that takes the person to the ticket', () => {
    mockState.positions = [];
    mockState.orders = [];
    render(perps());
    const empties: Array<[string, string, string]> = [
      ['Positions', 'positions', 'No open position on the venue.'],
      ['Open orders', 'orders', 'No open orders on the venue.'],
      ['History', 'history', 'No fills on the venue.'],
    ];
    for (const [tab, kind, sentence] of empties) {
      tabTo(tab);
      const empty = blotter().querySelector(`[data-testid="perps-empty-${kind}"]`)!;
      expect(empty, kind).not.toBeNull();
      expect(empty.querySelectorAll('svg')).toHaveLength(1);
      expect(empty.querySelector('p')?.textContent).toBe(sentence);
      const key = empty.querySelectorAll('button');
      expect(key).toHaveLength(1);
      expect(key[0]!.textContent).toBe('Trade BTC');
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => key[0]!.click());
      expect(document.activeElement?.closest('[data-testid="perps-ticket"]'), kind).not.toBeNull();
    }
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
