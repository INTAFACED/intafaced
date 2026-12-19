// @vitest-environment happy-dom
import { mockState, render, perps, unframed, blotter, host, rowOrder, screenWide, ETH_SHORT } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';

describe('/trade/perps, the positions table', () => {
  const columns = (table: Element) => [...table.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/[▲▼]/g, '').trim());
  const said = (el: Element) => {
    const copy = el.cloneNode(true) as Element;
    for (const unseen of copy.querySelectorAll('.lit-sr')) unseen.remove();
    return copy.textContent?.trim();
  };

  // Catches: a position that takes the desk's whole width again, with its side, size and result each in a column of its own, so its stop, its target and the keys that close it fall off the panel's end.
  it('opens on the desk as one short line: what is held, its result, how far liquidation is, its exits and its keys', () => {
    mockState.positions = [ETH_SHORT, ...mockState.positions];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(columns(positions).slice(0, 9)).toEqual([
      'Market',
      'Qty',
      'Mkt val',
      'Avg price',
      'Mark',
      'Open P&L',
      'Liquidation price',
      'Margin',
      'Take profit / stop',
    ]);
    const cell = (symbol: string, name: string) => positions.querySelector(`tr[data-symbol="${symbol}"] td[data-cell="${name}"]`)!;
    expect(cell('BTC-PERP', 'value').textContent).toBe('30,000.00');
    expect(cell('BTC-PERP', 'result').textContent).toBe('500 +1.7%');
    expect(cell('ETH-PERP', 'result').textContent).toBe('-20 −0.3%');
    const result = (symbol: string) => positions.querySelector(`tr[data-symbol="${symbol}"] [data-cell="unrealised"]`)!;
    expect([result('BTC-PERP').textContent, result('BTC-PERP').getAttribute('data-sign')]).toEqual(['500', 'up']);
    expect([result('ETH-PERP').textContent, result('ETH-PERP').getAttribute('data-sign')]).toEqual(['-20', 'down']);
    expect(said(cell('BTC-PERP', 'liquidation'))).toBe('54,000.0');
    expect(cell('BTC-PERP', 'liquidation').querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('10.0% from the mark');
    expect(said(cell('ETH-PERP', 'liquidation'))).toBe('not known');
  });

  it('shows on a phone each position in the redesign’s columns, its figures grouped, opening sorted by market', () => {
    screenWide(390);
    mockState.positions = [ETH_SHORT, ...mockState.positions];
    render(unframed());
    const positions = host.querySelector('[data-testid="venue-positions"]')!;
    const heads = columns(positions);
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
    expect(cell('BTC-PERP', 'value').textContent).toBe('30,000.00');
    expect(cell('BTC-PERP', 'entry').textContent).toBe('59,000.0');
    expect(cell('BTC-PERP', 'entry').querySelector('span')?.getAttribute('title')).toBe('59000');
    expect(cell('BTC-PERP', 'mark').textContent).toBe('60,000.0');
    expect(cell('BTC-PERP', 'liquidation').textContent).toBe('54,000.0');
    expect(cell('BTC-PERP', 'unrealised').textContent).toBe('500');
    expect(cell('BTC-PERP', 'unrealised-pct').textContent).toBe('+1.69%');
    expect(cell('BTC-PERP', 'unrealised-pct').getAttribute('data-sign')).toBe('up');
    expect(cell('ETH-PERP', 'unrealised-pct').textContent).toBe('−0.33%');
    expect(cell('ETH-PERP', 'unrealised').getAttribute('data-sign')).toBe('down');
    expect(cell('BTC-PERP', 'last').textContent).toBe('—');
    expect(heads.join(' ')).not.toMatch(/today|1D/i);
  });

  // Catches: the desk's Margin cell printed ungrouped beside a grouped Mkt val, or rounded or trimmed away from the venue's exact figure that the journeys compare it to; the cell takes any string, so no type or schema holds its format and the other cases never read it.
  it('#15063 groups the Margin cell like Mkt val and keeps every place the venue sent', () => {
    mockState.positions = mockState.positions.map((p) => (p.symbol === 'BTC-PERP' ? { ...p, margin: '1738.920' } : p));
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(positions.querySelector('tr[data-symbol="BTC-PERP"] td[data-cell="margin"]')!.textContent).toBe('1,738.920');
  });

  it('shows each price at its market’s own digits, the venue’s exact figure on hover', () => {
    mockState.positions = mockState.positions.map((p) =>
      p.symbol === 'BTC-PERP'
        ? { ...p, entryPrice: '59000.04', markPrice: '60000.123456', liquidationPrice: { known: true, value: '42428.2818565401' } }
        : p,
    );
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    const cell = (name: string) => positions.querySelector(`tr[data-symbol="BTC-PERP"] td[data-cell="${name}"]`)!;
    const hover = (name: string) => cell(name).querySelector('[title]')?.getAttribute('title');
    expect(said(cell('liquidation'))).toBe('42,428.3');
    expect(hover('liquidation')).toBe('42428.2818565401');
    expect(cell('entry').textContent).toBe('59,000.0');
    expect(hover('entry')).toBe('59000.04');
    expect(cell('mark').textContent).toBe('60,000.1');
    expect(hover('mark')).toBe('60000.123456');
  });
});
