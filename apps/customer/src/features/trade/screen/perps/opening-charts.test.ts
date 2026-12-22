// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { openingOf } from './opening-charts';

describe('the charts asked for before the desk is drawn', () => {
  beforeEach(() => localStorage.clear());

  it('are the untouched first chart for a trader who never changed a layout', () => {
    expect(openingOf(null, 'ETH-PERP', 0)).toEqual({
      symbol: 'ETH-PERP',
      charts: [{ symbol: 'ETH-PERP', interval: '5m', limit: 240 }],
    });
  });

  it('are each chart of the saved layout, a linked one on the order market and a free one on its own', () => {
    const chart = (id: string, settings: Record<string, string>) => ({
      id,
      type: 'chart' as const,
      settings,
      grid: { x: 0, y: 0, w: 12, h: 12 },
    });
    const desk = {
      v: 2 as const,
      columns: 24 as const,
      panels: [chart('one', { interval: '1h' }), chart('two', { interval: '4h', symbol: 'SOL-PERP' })],
    };
    const layouts = { active: 'mine', layouts: [{ id: 'mine', name: 'Mine', desk }] };
    expect(openingOf(layouts, 'BTC-PERP', 0).charts).toEqual([
      { symbol: 'BTC-PERP', interval: '1h', limit: 240 },
      { symbol: 'SOL-PERP', interval: '4h', limit: 240 },
    ]);
  });
});
