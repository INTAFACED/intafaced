// @vitest-environment happy-dom
import { mockState, render, perps, blotter, rowOrder, ETH_SHORT } from '../testing/desk-render.test-util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The positions tab under the chart, in the redesign's columns (issue 12900).
describe('/trade/perps, the positions table', () => {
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
    // Each price at its market's own digits (BTC-PERP's tick is 0.1), the venue's exact figure on hover (J-derivatives-01 #9).
    expect(cell('BTC-PERP', 'entry').textContent).toBe('59,000.0');
    expect(cell('BTC-PERP', 'entry').querySelector('span')?.getAttribute('title')).toBe('59000');
    expect(cell('BTC-PERP', 'mark').textContent).toBe('60,000.0');
    expect(cell('BTC-PERP', 'liquidation').textContent).toBe('54,000.0');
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

  // Every order's status is the redesign's outlined pill with corners of 4 (S21); a cancelled one is drawn in the down colour.
  it('draws every order status as the redesign’s pill, a cancelled one in the down colour', () => {
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(/\.pd-blotter td\[data-cell='status'\] > bdi \{[^}]*border-radius: 0\.2857rem;/);
    expect(css).toMatch(/\.pd-blotter td\[data-status='canceled'\] > bdi,[^{]*\{[^}]*color: var\(--lit-down-text\);/);
  });
});
