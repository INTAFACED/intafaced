// @vitest-environment happy-dom
import { mockState, render, perps, blotter, rowOrder, ETH_SHORT } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';

describe('/trade/perps, the positions table', () => {
  it('shows each position in the redesign’s columns, its figures grouped, opening with what needs you first', () => {
    mockState.positions = [ETH_SHORT, ...mockState.positions];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    const heads = [...positions.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/[▲▼]/g, '').trim());
    expect(heads.slice(0, 12)).toEqual([
      'Market',
      'Side',
      'Qty',
      'Mkt value',
      'Avg price',
      'Mark',
      'Last',
      'Open P&L',
      'P&L %',
      'Margin',
      'Leverage',
      'Liq. price',
    ]);
    const stop = [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Stop'))!;
    expect(stop.getAttribute('aria-sort')).toBe('ascending');
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const cell = (symbol: string, name: string) => positions.querySelector(`tr[data-symbol="${symbol}"] td[data-cell="${name}"]`)!;
    expect(cell('BTC-PERP', 'value').textContent).toBe('30,000.00');
    expect(cell('BTC-PERP', 'entry').textContent).toBe('59,000.0');
    expect(cell('BTC-PERP', 'mark').textContent).toBe('60,000.0');
    expect(cell('BTC-PERP', 'liquidation').textContent).toBe('54,000.0');
    expect(cell('BTC-PERP', 'unrealised').textContent).toBe('+500.00');
    expect(cell('BTC-PERP', 'unrealised-pct').textContent).toBe('+1.69%');
    expect(cell('BTC-PERP', 'unrealised-pct').getAttribute('data-sign')).toBe('up');
    expect(cell('ETH-PERP', 'unrealised-pct').textContent).toBe('−0.33%');
    expect(cell('ETH-PERP', 'unrealised').textContent).toMatch(/^−\d/);
    expect(cell('ETH-PERP', 'unrealised').getAttribute('data-sign')).toBe('down');
    expect(cell('BTC-PERP', 'last').textContent).toBe('—');
    expect(heads.join(' ')).not.toMatch(/today|1D/i);
  });

  // Catches: the desk's Margin cell printed ungrouped beside a grouped Mkt val, or with every place the venue sent beside money in cents; the cell takes any string, so no type or schema holds its format and the other cases never read it.
  it('#15063 groups the Margin cell like Mkt val, in cents as all money on the desk', () => {
    mockState.positions = mockState.positions.map((p) => (p.symbol === 'BTC-PERP' ? { ...p, margin: '1738.920' } : p));
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(positions.querySelector('tr[data-symbol="BTC-PERP"] td[data-cell="margin"]')!.textContent).toBe('1,738.92');
  });

  it('shows each price at its market’s own digits, with no longer figure in its name', () => {
    mockState.positions = mockState.positions.map((p) =>
      p.symbol === 'BTC-PERP'
        ? { ...p, entryPrice: '59000.04', markPrice: '60000.123456', liquidationPrice: { known: true, value: '42428.2818565401' } }
        : p,
    );
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    const cell = (name: string) => positions.querySelector(`tr[data-symbol="BTC-PERP"] td[data-cell="${name}"]`)!;
    expect(['liquidation', 'entry', 'mark'].map((name) => cell(name).textContent)).toEqual(['42,428.3', '59,000.0', '60,000.1']);
    expect(positions.querySelector('[title]')).toBeNull();
  });
});
