// @vitest-environment happy-dom
import { mockState, render, perps, blotter, rowOrder, ETH_SHORT } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

// The positions tab under the chart, in the redesign's columns (issue 12900).
describe('/trade/perps, the positions table', () => {
  it('sorts the positions by a header, money compared as decimals, with the arrow on the sorted header', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    // The redesign's column names (issue 12900): the unrealised result is the open P&L, the size the quantity.
    const head = () =>
      [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Open P&L') && !th.textContent.includes('%'))!;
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

  // Issue 12900: the redesign's columns, its figures grouped, and the table opening sorted by market with its arrow.
  it('shows each position in the redesign’s columns, its figures grouped, opening sorted by market', () => {
    mockState.positions = [ETH_SHORT, ...mockState.positions];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    const heads = [...positions.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/[▲▼]/g, '').trim());
    expect(heads.slice(0, 12)).toEqual([
      'Market',
      'Side',
      'Qty',
      'Mkt val',
      'Mark',
      'Avg price',
      'Last',
      'Open P&L',
      'Open P&L %',
      'Margin',
      'Leverage',
      'Liquidation price',
    ]);
    const market = [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Market'))!;
    expect(market.getAttribute('aria-sort')).toBe('ascending');
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const cell = (symbol: string, name: string) => positions.querySelector(`tr[data-symbol="${symbol}"] td[data-cell="${name}"]`)!;
    // 0.5 at 60,000 is 30,000; 500 on a cost of 0.5 at 59,000 is +1.69%.
    expect(cell('BTC-PERP', 'value').textContent).toBe('30,000.00');
    // The venue's own figures stay its exact decimals (J-derivatives-01 #9's words); the worked-out ones are grouped.
    expect(cell('BTC-PERP', 'entry').textContent).toBe('59000');
    expect(cell('BTC-PERP', 'unrealised').textContent).toBe('500');
    expect(cell('BTC-PERP', 'unrealised-pct').textContent).toBe('+1.69%');
    expect(cell('BTC-PERP', 'unrealised-pct').getAttribute('data-sign')).toBe('up');
    expect(cell('ETH-PERP', 'unrealised-pct').textContent).toBe('−0.33%');
    expect(cell('ETH-PERP', 'unrealised').getAttribute('data-sign')).toBe('down');
    // The venue publishes no last print for a perpetual here: a dash, never a guess.
    expect(cell('BTC-PERP', 'last').textContent).toBe('—');
    // Nothing for today's result: the venue publishes no price at the start of the day.
    expect(heads.join(' ')).not.toMatch(/today|1D/i);
  });

  it('keeps the positions table’s header line when there is no position, its words under it', () => {
    mockState.positions = [];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(positions.querySelectorAll('thead th').length).toBeGreaterThan(10);
    expect(positions.querySelector('tbody tr[data-empty] [data-testid="perps-empty-positions"]')).not.toBeNull();
  });
});
