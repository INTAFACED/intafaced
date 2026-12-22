import { describe, expect, it } from 'vitest';
import { addIndependent, summitDesk, type Plan } from './desk-plan';
import { chooseIn, drawable, marketOf, readLayouts, withChartView } from '../perps/layouts';

const market = { symbol: 'A-PERP', kind: 'perpetual', venue: 'test' } as const;
const others = [...'BCDEFGHIJKLMNOPQ'].map((symbol) => symbol + '-PERP');
const planAt = (width: number, plan: Plan) => summitDesk({ market, others, width, plan });
describe('Summit workspaces', () => {
  // Catches: a gap, overlap or lost widget after restoring a preset at a width boundary. Valid individual grids can still leave holes.
  it.each([1024, 1239, 1240, 1440, 1649, 1650, 1700, 1900, 2350, 2560, 2999, 3000, 5120])(
    'keeps every cell covered once and the saved layout intact at %i',
    (width) => {
      for (const plan of ['trade', 'focus', 'timeframes', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const) {
        const desk = planAt(width, plan);
        expect(drawable(desk)).toBe(true);
        const charts = desk.panels.filter((p) => p.type === 'chart');
        const main = plan === 'trade' ? 1 : plan === 'focus' ? 2 : plan === 'timeframes' ? 4 : plan;
        const side = width >= 3000 && (plan === 'trade' || plan === 'focus') ? 6 : 0;
        expect(charts).toHaveLength(main + side);
        if (plan === 'trade') expect(charts[0]?.settings.interval).toBeUndefined();
        expect(desk.panels.filter((p) => p.type === 'order-entry')).toHaveLength(1);
        expect(desk.panels.filter((p) => p.id === 'equity' && p.type === 'account')).toHaveLength(1);
        let wrong = 0;
        for (let i = 0.1; i < 24; i += 0.5)
          for (let j = 0.1; j < 24; j += 0.5)
            if (desk.panels.filter(({ grid: g }) => i >= g.x && i < g.x + g.w && j >= g.y && j < g.y + g.h).length !== 1) wrong += 1;
        expect(wrong, String(plan)).toBe(0);
        expect(
          desk.panels.reduce((sum, { grid: g }) => sum + g.w * g.h, 0),
          String(plan),
        ).toBe(24 * 24);
        const saved = { active: 'summit', layouts: [{ name: 'Summit', id: 'summit', desk }] };
        expect(readLayouts(JSON.stringify(saved), () => null)).toEqual(saved);
      }
    },
  );
  // Catches: an ultrawide ticket stretched until its names and boxes are a hand apart. Any whole number of columns is a valid grid.
  it.each([2560, 3440, 3840, 4000, 5120])('keeps the order ticket a ticket’s width at %i', (width) => {
    const ticket = planAt(width, 'trade').panels.find((p) => p.type === 'order-entry')!;
    const px = (ticket.grid.w / 24) * width;
    expect(px).toBeGreaterThanOrEqual(300);
    expect(px).toBeLessThanOrEqual(500);
  });
  // Catches: one interval change overwriting every linked chart. The saved schema allows both sync modes.
  it('keeps the four timeframes independently adjustable', () => {
    const desk = planAt(1440, 'timeframes');
    const changed = withChartView(desk, 'chart-2', { interval: '1d' });
    expect(changed.panels.filter((p) => p.type === 'chart').map((p) => p.settings.interval)).toEqual(['5m', '1d', '1h', '4h']);
  });
  // Catches: a comparison changing the order market. Valid link groups can still assign the wrong chart to the ticket.
  it('keeps the ticket on its market while a comparison is being changed', () => {
    const desk = planAt(2560, 4);
    const selected = chooseIn(desk, 'chart-2', { ...market, symbol: others[4]! }, market);
    expect(selected.order).toBeNull();
    const shown = (id: string) =>
      marketOf(
        selected.desk,
        selected.desk.panels.find((p) => p.id === id)!,
        market,
      ).symbol;
    expect(shown('chart-2')).toBe(others[4]);
    expect(shown('order')).toBe(market.symbol);
    expect(shown('chart')).toBe(market.symbol);
  });
  // Catches: splitting the positions table instead of the chart or inheriting its market. Both arrangements are valid grids.
  it('opens an independent chart beside the first and leaves the records area alone', () => {
    const desk = planAt(1440, 'trade');
    const added = addIndependent(desk, 'chart', market, others);
    expect(drawable(added)).toBe(true);
    expect(added.panels.find((p) => p.id === 'positions')?.grid).toEqual(desk.panels.find((p) => p.id === 'positions')?.grid);
    const chart = added.panels.at(-1)!;
    expect(marketOf(added, chart, market).symbol).toBe(others[0]);
    expect(added.links?.members[chart.id]).toBeUndefined();
  });
});
