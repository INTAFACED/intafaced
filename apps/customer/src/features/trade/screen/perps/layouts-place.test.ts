import { describe, expect, it } from 'vitest';
import type { DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { addWidget, rememberRemoved, summitDesk, type Plan } from '../summit/desk-plan';
import { boxInSplits, boxOfGrid, dropMap, everyTarget, targetAt, type Target } from './frame/drag-target';
import { drawable, moveBorder, placeBeside, removePanel, SPOT_PANEL_TYPES, swapPanels, treeOf, type Tree } from './layouts';
import { inRoom, ROOM_GAP, roomyRules, shownIn, usableRules, type Room } from './layouts-room';

const market = { symbol: 'A-PERP', kind: 'perpetual', venue: 'test' } as const;
const others = Array.from({ length: 20 }, (_, i) => `M${i}-PERP`);
const ROOMS = [
  { width: 1432, height: 780 },
  { width: 2552, height: 1320 },
  { width: 5112, height: 1320 },
] as const satisfies readonly Room[];
const deskAt = (room: Room, plan: Plan = 'trade') => summitDesk({ market, others, width: room.width + 8, plan });
const gridOf = (desk: DeskWorkspaceV2, id: string) => desk.panels.find((p) => p.id === id)!.grid;
const boxesOf = (desk: DeskWorkspaceV2, room: Room) =>
  new Map(desk.panels.map((p) => [p.id, boxOfGrid(p.grid, { x: 0, y: 0, w: room.width, h: room.height }, ROOM_GAP, false)]));

function faults(desk: DeskWorkspaceV2, room: Room): string[] {
  const { least } = usableRules(room);
  const small = desk.panels.filter((p) => p.grid.w < least(p, 'cols') || p.grid.h < least(p, 'rows')).map((p) => `${p.id} is too small`);
  return drawable(desk) ? small : ['a gap or an overlap', ...small];
}

const land = (desk: DeskWorkspaceV2, id: string, target: Target, room: Room) =>
  inRoom(desk, room, (rules) =>
    'swap' in target
      ? swapPanels(desk, id, target.swap, rules)
      : placeBeside(
          desk,
          desk.panels.find((p) => p.id === id)!,
          target,
          rules,
        ),
  );
const splitsOf = (tree: Tree | null): string[] => (tree?.kind === 'split' ? [tree.path, ...splitsOf(tree.a), ...splitsOf(tree.b)] : []);

describe('widgets on the Summit desk', () => {
  // Catches: a drop, an add, a removal or a resize that leaves a hole, an overlap or a widget nobody can use. Each step alone type-checks.
  it.each(ROOMS)('stay whole and usable through any run of changes at $width', (room) => {
    let seed = room.width;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let desk = shownIn(deskAt(room), room)!;
    let landed = 0;
    for (let step = 0; step < 300; step += 1) {
      const panel = desk.panels[next(desk.panels.length)]!;
      const splits = splitsOf(treeOf(desk));
      const did = next(5);
      if (did === 0)
        desk = addWidget(desk, { type: (['chart', 'depth', 'orders', ...SPOT_PANEL_TYPES] as const)[next(11)]! }, market, others, { room });
      else if (did === 1) desk = removePanel(desk, panel.id, market);
      else if (did === 2 && splits.length > 0)
        desk = moveBorder(desk, splits[next(splits.length)]!, next(2400) / 100, (p) => roomyRules(desk, room).least(p, 'cols'), 1 / 64);
      else {
        const targets = everyTarget(dropMap(desk, boxesOf(desk, room), panel.id, false));
        const moved = targets.length > 0 ? land(desk, panel.id, targets[next(targets.length)]!, room) : null;
        if (moved) landed += 1;
        desk = moved ?? desk;
      }
      if (did === 2) desk = shownIn(desk, room) ?? desk;
      expect(faults(desk, room), `step ${step}`).toEqual([]);
    }
    expect(landed).toBeGreaterThan(50);
  });

  // Catches: the sixteenth chart refused, or drawn as a sliver, because each new one halves the last.
  it.each(ROOMS)('hold from one chart to sixteen at $width', (room) => {
    let desk = shownIn(deskAt(room, 1), room)!;
    if (room.width < 2000) for (const id of ['equity', 'markets', 'positions']) desk = removePanel(desk, id, market);
    for (let charts = 2; charts <= 16; charts += 1) {
      desk = addWidget(desk, { type: 'chart' }, market, others, { room });
      expect(desk.panels.filter((p) => p.type === 'chart')).toHaveLength(charts);
      expect(faults(desk, room), `${charts} charts`).toEqual([]);
    }
  });

  // Catches: a removed ticket, table or list coming back in another place, or without the settings the trader gave it.
  it.each(ROOMS)('come back where they were, as they were, at $width', (room) => {
    const template = deskAt(room);
    for (const { id, type } of template.panels.filter((p) => !p.settings.summitView && p.type !== 'chart')) {
      const kept = { ...template, panels: template.panels.map((p) => (p.id === id ? { ...p, settings: { ...p.settings, mine: id } } : p)) };
      const panel = kept.panels.find((p) => p.id === id)!;
      const gone = removePanel(kept, id, market);
      expect(
        gone.panels.some((p) => p.id === id),
        id,
      ).toBe(false);
      rememberRemoved(`${room.width}-${id}`, kept, panel);
      const back = addWidget(gone, { type: type as 'orders' }, market, others, { room, template, layout: `${room.width}-${id}` });
      expect(gridOf(back, id), id).toEqual(panel.grid);
      expect(back.panels.find((p) => p.id === id)!.settings, id).toEqual(panel.settings);
      expect(back.links?.members[id], id).toBe(kept.links?.members[id]);
    }
  });

  // Catches: a ticket dragged across the desk swelling to half the chart it lands beside.
  it('keep their own width when they land beside a wider one, and only what they touch gives way', () => {
    const room = ROOMS[1];
    const desk = deskAt(room);
    const moved = land(desk, 'order', { beside: ['chart'], side: 'start' }, room)!;
    expect(gridOf(moved, 'order').w).toBe(gridOf(desk, 'order').w);
    expect(gridOf(moved, 'order').x).toBe(gridOf(desk, 'chart').x);
    for (const id of ['equity', 'markets', 'depth', 'tape']) expect(gridOf(moved, id).w, id).toBeGreaterThanOrEqual(gridOf(desk, id).w);
    expect(faults(moved, room)).toEqual([]);
  });

  // Catches: the ladder swelling to twice its width, and the chart shrinking, when the ticket beside it leaves.
  it.each(ROOMS)('leave their room to the chart and take it back from the chart, at $width', (room) => {
    const desk = deskAt(room);
    const others = desk.panels.filter((p) => p.grid.y + p.grid.h <= 18 && !['order', 'chart'].includes(p.id));
    const gone = removePanel(desk, 'order', market);
    const moved = land(desk, 'order', { beside: ['chart'], side: 'start' }, room)!;
    for (const { id, grid } of others) {
      expect(gridOf(gone, id).w, `${id} once the ticket is gone`).toBe(grid.w);
      expect(gridOf(moved, id).w, `${id} once the ticket has moved`).toBe(grid.w);
    }
    expect(gridOf(gone, 'chart').w).toBe(gridOf(desk, 'chart').w + gridOf(desk, 'order').w);
    expect(gridOf(moved, 'chart').w).toBe(gridOf(desk, 'chart').w);
    rememberRemoved(
      `chart-gives-${room.width}`,
      desk,
      desk.panels.find((p) => p.id === 'order')!,
    );
    const back = addWidget(
      gone,
      { type: 'order-entry' },
      market,
      others.map((p) => p.id),
      { room, layout: `chart-gives-${room.width}` },
    );
    for (const { id, grid } of desk.panels) expect(gridOf(back, id), `${id} once the ticket is back`).toEqual(grid);
  });

  // Catches: an outline a few pixels off the place a panel lands in the layouts drawn as nested splits, each with its own 1px line.
  it('are outlined where nested splits draw them, on either reading side', () => {
    const at = (id: string, x: number, w: number) => ({ id, type: 'chart' as const, settings: {}, grid: { x, y: 0, w, h: 24 } });
    const tree = treeOf({ v: 2, columns: 24, panels: [at('a', 0, 6), at('b', 6, 6), at('c', 12, 12)] })!;
    const desk = { x: 10, y: 5, w: 1201, h: 600 };
    const boxes = (rtl: boolean) => ['a', 'b', 'c'].map((id) => boxInSplits(tree, id, desk, rtl));
    const [y, h] = [5, 600];
    expect(boxes(false)).toEqual([
      { x: 10, y, w: 299.5, h },
      { x: 310.5, y, w: 299.5, h },
      { x: 611, y, w: 600, h },
    ]);
    expect(boxes(true)).toEqual([
      { x: 911.5, y, w: 299.5, h },
      { x: 611, y, w: 299.5, h },
      { x: 10, y, w: 600, h },
    ]);
  });

  // Catches: a pointer near a shared edge reaching one widget only, so a full-width row or a full-height column can't be made.
  it('take a place beside one widget, a whole group or the whole desk, by how near its edge the pointer is', () => {
    const room = ROOMS[1];
    const desk = deskAt(room);
    const map = dropMap(desk, boxesOf(desk, room), 'markets', false);
    const chart = map.boxes.get('chart')!;
    const x = chart.x + chart.w / 2;
    expect(targetAt(map, x, chart.y + chart.h / 2)).toEqual({ swap: 'chart' });
    expect(targetAt(map, x, chart.y + chart.h - 90)).toEqual({ beside: ['chart'], side: 'bottom' });
    const top = targetAt(map, x, 1);
    expect(top && 'beside' in top ? new Set(top.beside) : top).toEqual(
      new Set(desk.panels.map((p) => p.id).filter((id) => id !== 'markets')),
    );
    const row = land(desk, 'markets', top!, room)!;
    expect(gridOf(row, 'markets')).toMatchObject({ x: 0, y: 0, w: 24 });
    expect(targetAt(map, x, -400)).toBeNull();
    const own = map.boxes.get('markets')!;
    expect(targetAt(map, own.x + own.w / 2, own.y + own.h / 2)).toBeNull();
  });

  // Catches: a desk saved on a wide screen opening on a laptop with a ticket too narrow to type in.
  it('give each other room when a desk opens in a smaller window, and the saved desk is not touched', () => {
    const wide = deskAt(ROOMS[1]);
    const shown = shownIn(wide, ROOMS[0])!;
    expect(faults(shown, ROOMS[0])).toEqual([]);
    expect(shownIn(wide, ROOMS[1])).toBe(wide);
    expect(shownIn(deskAt(ROOMS[2]), { width: 900, height: 400 })).toBeNull();
  });
});
