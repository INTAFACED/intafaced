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
  // Catches: a market charted twice, a chart of the desk's own market passing for another, or a hole in the desk when few other markets trade.
  it.each([0, 1, 2, 3, 4, 5, 6, 9])('gives each of %i other markets one side chart, up to six, and leaves no hole', (count) => {
    for (const plan of ['trade', 'focus'] as const) {
      const traded = others.slice(0, count);
      const desk = summitDesk({ market, others: traded, width: 5120, plan });
      expect(drawable(desk)).toBe(true);
      const side = desk.panels.filter((p) => p.type === 'chart' && p.grid.x < 6);
      const expected = traded.slice(0, 6);
      if (count > 0) expect(side.map((p) => p.settings.symbol)).toEqual(expected);
      else
        expect(side.map((p) => [p.settings.symbol, p.settings.interval, desk.links?.members[p.id]])).toEqual([[undefined, '1d', 'green']]);
      expect(side.reduce((cells, { grid }) => cells + grid.w * grid.h, 0)).toBe(6 * 18);
      expect(new Set(side.map(({ grid: g }) => `${g.x} ${g.y}`)).size).toBe(side.length);
    }
  });
  // Catches: a stranger's market in the first view while the person's own list trades, one pair and interval drawn twice, or a gap where a held market could stand; every one of those is a valid desk.
  it('opens an ultrawide desk on the person’s own markets, then the busiest, then what they hold at other timeframes', () => {
    const side = (traded: readonly string[], own: readonly string[], held: readonly string[]) =>
      summitDesk({ market, others: traded, first: { own, held }, width: 5120, plan: 'trade' })
        .panels.filter((p) => p.type === 'chart' && p.grid.x < 6)
        .map((p) => `${p.settings.symbol} ${p.settings.interval}`);
    expect(side(others, ['E-PERP', 'A-PERP', 'GONE-PERP', 'C-PERP', 'E-PERP'], ['A-PERP'])).toEqual([
      'E-PERP 1h',
      'C-PERP 1h',
      'B-PERP 1h',
      'D-PERP 1h',
      'F-PERP 1h',
      'G-PERP 1h',
    ]);
    expect(side(['B-PERP'], [], ['A-PERP', 'A-PERP', 'B-PERP', 'GONE-PERP'])).toEqual([
      'B-PERP 1h',
      'A-PERP 4h',
      'B-PERP 4h',
      'A-PERP 1d',
      'B-PERP 1d',
      'A-PERP 15m',
    ]);
    expect(side(['B-PERP'], [], [])).toEqual(['B-PERP 1h']);
  });
  // Catches: the two short lists as tall as the results and the closed trades on a new ultrawide desk, or a narrower wide desk whose places moved with it.
  it.each([
    [3440, [6, 6, 6, 6]],
    [3840, [3, 3, 9, 9]],
    [5120, [3, 3, 9, 9]],
  ])('at %i gives exposure, exits, results and closed trades %j rows', (width, rows) => {
    const right = planAt(width, 'trade').panels.filter((p) => p.grid.x === 21);
    expect(right.map((p) => p.id)).toEqual(['exposure', 'protection', 'pnl', 'history']);
    expect(right.map((p) => p.grid.h)).toEqual(rows);
  });
  // Catches: the same chart drawn again and again when more charts are asked for than markets trade.
  it('shows a market again only at another interval', () => {
    for (const traded of [[], others.slice(0, 1), others.slice(0, 3), others]) {
      const charts = summitDesk({ market, others: traded, width: 2560, plan: 8 }).panels.filter((p) => p.type === 'chart');
      const shown = charts.map((p) => `${p.settings.symbol ?? market.symbol} ${p.settings.interval}`);
      expect(charts).toHaveLength(8);
      const most = Math.min(8, 5 * traded.length + (traded.length === 0 ? 5 : 1));
      expect(new Set(shown).size).toBe(most);
    }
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
