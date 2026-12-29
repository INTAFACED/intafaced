import { expect, it } from 'vitest';
import { charts, deskAt, desksOn, filled, first, kinds, knows, pinned, read, ready, save, written, WORKSPACES } from './desks';
import { groups, ids, stand } from './layout';

// A repeated group key draws two charts in one space. A fold can hide the order or the risk numbers.
it.each([
  [6087, 1652],
  [5112, 1378],
  [5112, 1228],
  [3000, 920],
  [2242, 1227],
  [1702, 918],
])('keeps the three workspaces usable at %i by %i', (w, h) => {
  for (const name of WORKSPACES) {
    const desk = ready(name, w, h, kinds),
      { tree, boxes } = desk;
    const places = stand(tree, { x: 0, y: 0, w, h }, knows(boxes, kinds)).groups;
    expect(places.size).toBe(groups(tree).length);
    expect(ids(tree).sort()).toEqual(Object.keys(boxes).sort());
    for (const g of groups(tree)) {
      const r = places.get(g.g)!;
      expect(r.w + r.x).toBeLessThanOrEqual(w);
      expect(r.h + r.y).toBeLessThanOrEqual(h);
      const min = knows(boxes, kinds)(g.on).least;
      expect(r.w).toBeGreaterThanOrEqual(min.w);
      expect(r.h).toBeGreaterThanOrEqual(min.h);
    }
    const shown = groups(tree).map((g) => boxes[g.on]!.kind);
    expect(shown).toEqual(expect.arrayContaining(['chart', 'ticket', name === 'scan' ? 'scanner' : 'exposure']));
    if (name === 'execution' && w >= 3000) {
      expect(shown).toEqual(expect.arrayContaining(['book', 'trades', 'positions', 'orders', 'scanner', 'history', 'watchlist']));
      expect(ids(tree)).toContain('funding1');
      if (w >= 5000) expect(shown).toContain('funding');
      const ticket = places.get('ticket')!;
      expect(ticket.x).toBeGreaterThan(w * 0.45);
      expect(ticket.x).toBeLessThan(w * 0.61);
      expect(places.get('risk')!.x).toBe(places.get('book')!.x);
    }
  }
});

// The ticket and its three timeframes must stay on the same market when the previous one moves into a smaller chart.
it('switches the active market and keeps six independent comparisons', () => {
  const d = ready('execution', 6087, 1652, kinds);
  const top = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'XRP', 'GOLD'];
  const a = filled(d, { main: 'BTC', top }),
    b = filled(d, { main: 'ETH', top, was: a.boxes });
  for (const x of [a, b]) {
    const all = charts(x).map((id) => x.boxes[id]!);
    expect(all.filter((c) => c.link === 1).map((c) => c.chosen)).toEqual([{ step: '1m' }, { step: '15m' }, { step: '4h' }]);
    expect(x.boxes['ticket1']!.link).toBe(1);
    expect(
      all
        .filter((c) => c.link === 0)
        .map((c) => c.market)
        .sort(),
    ).toEqual(top.filter((c) => c !== (x === a ? 'BTC' : 'ETH')).sort());
  }
});

// Existing shortcuts and hand-edited widths must survive a reload and moving the window between screens.
it('remembers independent edits without replacing a saved desk', () => {
  const start = { ...first(), on: 'execution' };
  const edit = (w: number, h: number, step: string) => {
    const d = deskAt(desksOn(start), w, h, kinds);
    d.boxes['chart1']!.chosen = { step };
    return d;
  };
  const saved = save(save(start, 'ultra', edit(5112, 1378, '5m')), 'laptop', edit(1702, 918, '1h'));
  const { desks, hurt } = read(JSON.parse(JSON.stringify(written(saved))), kinds);
  expect(hurt).toBeNull();
  expect(deskAt(desksOn(desks), 5112, 1228, kinds).boxes['chart1']!.chosen).toEqual({ step: '5m' });
  expect(deskAt(desksOn(desks), 1702, 918, kinds).boxes['chart1']!.chosen).toEqual({ step: '1h' });
  expect(pinned(desks, null, true).map((s) => s.id)).toEqual(['trading', 'focus', ...WORKSPACES]);
});

// A wider layout must not stretch the primary candles, hide the ticket, or open two copies of the same comparison.
it.each([
  [6087, 1652],
  [5112, 1378],
  [5112, 1228],
  [4200, 970],
])('shows the whole Pro desk at %i × %i', (w, h) => {
  const d = ready('pro', w, h, kinds),
    g = groups(d.tree),
    places = stand(d.tree, { x: 0, y: 0, w, h }, knows(d.boxes, kinds)).groups;
  expect(g).toHaveLength(30);
  expect(places.has('pulse')).toBe(false);
  const scan = places.get('scan')!,
    trades = places.get('blocks')!;
  expect(trades.y).toBeGreaterThanOrEqual(scan.y + scan.h);
  expect(trades.w).toEqual(scan.w);
  expect(trades.x).toEqual(scan.x);
  expect(trades.h).toBeGreaterThanOrEqual(160);
  for (const id of ['profile1', 'blocks1']) expect(d.boxes[id]?.link).toBe(1);
  expect(places.has('heatmap')).toBe(false);
  expect(places.size).toBe(g.length);
  expect(charts(d)).toHaveLength(12);
  expect(places.get('chart')!.w).toBeLessThan(w * 0.29);
  expect(places.get('ticket')!.x).toBeGreaterThan(w * 0.46);
  expect(places.get('ticket')!.x).toBeLessThan(w * 0.6);
  for (const name of ['depth', 'flow', 'profile', 'blocks', 'relative', 'turnover', 'risk', 'scan', 'trades', 'orders', 'past', 'funding'])
    expect(places.has(name), name).toBe(true);
  const active = charts(d).filter((id) => d.boxes[id]!.link === 1);
  expect(active.map((id) => d.boxes[id]!.chosen)).toMatchObject([
    {
      step: '1m',
      studies: [
        { id: 'ema', p: [9] },
        { id: 'ema', p: [21] },
        { id: 'rsi', p: [14] },
      ],
    },
    { step: '15m', studies: [{ id: 'vwap' }, { id: 'ema', p: [21] }] },
    {
      step: '4h',
      studies: [
        { id: 'ema', p: [50] },
        { id: 'ema', p: [200] },
      ],
    },
  ]);
  const top = Array.from({ length: 10 }, (_, n) => 'coin' + n);
  const live = filled(d, { main: 'coin0', top });
  expect(
    new Set(
      charts(d)
        .filter((id) => d.boxes[id]!.link === 0)
        .map((id) => live.boxes[id]!.market),
    ),
  ).toEqual(new Set(top.slice(1)));
});
