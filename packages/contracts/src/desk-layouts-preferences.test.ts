/**
 * The saved-layout contract for a free-form desk: a versioned list of panels, each with a type from an open
 * registry, its own settings and a grid position and size; named layouts per person; a default layout per desk; and
 * today's (v1) layouts read into it by one migration, tested both ways.
 */
import { describe, expect, it } from 'vitest';
import {
  DESK_GRID_COLUMNS,
  DESK_PERP_PRESET_IDS,
  DESK_PERP_PRESETS,
  DESK_PERP_ROWS,
  DESK_SPOT_PRESET_IDS,
  deskLayoutCount,
  deskLayoutSchema,
  deskWorkspaceV1Schema,
  DESK_PANELS_HARD_MAX,
  defaultLayoutFor,
  deskLayoutsValueSchema,
  deskWorkspaceV2Schema,
  isKnownPanelType,
  legacyDeskOf,
  readDeskWorkspace,
  type DeskLayoutsValue,
  type DeskPerpPresetId,
  type DeskWorkspaceV1,
  type DeskWorkspaceV2,
} from './desk-layouts-preferences.js';

const SAVED_AT = '2026-11-27T08:00:00.000Z';

/** Ten panels tiling a 24-column grid, one of a type no screen knows yet. */
const TEN_PANELS: DeskWorkspaceV2 = {
  v: 2,
  columns: DESK_GRID_COLUMNS,
  panels: [
    {
      id: 'chart-1',
      type: 'chart',
      settings: { symbol: 'BTC/USDT', interval: '15m', studies: ['ema', 'rsi'] },
      grid: { x: 0, y: 0, w: 12, h: 16 },
    },
    { id: 'ticket', type: 'order-entry', settings: { side: 'buy', kind: 'limit' }, grid: { x: 12, y: 0, w: 6, h: 16 } },
    { id: 'book', type: 'depth', settings: { levels: 20, grouping: '0.1' }, grid: { x: 18, y: 0, w: 6, h: 8 } },
    { id: 'tape', type: 'tape', settings: {}, grid: { x: 18, y: 8, w: 6, h: 8 } },
    { id: 'positions', type: 'positions', settings: { columns: ['symbol', 'size', 'pnl'] }, grid: { x: 0, y: 16, w: 12, h: 8 } },
    { id: 'orders', type: 'orders', settings: { show: 'open' }, grid: { x: 12, y: 16, w: 12, h: 8 } },
    { id: 'watch', type: 'watchlist', settings: { list: 'majors' }, grid: { x: 0, y: 24, w: 6, h: 10 } },
    { id: 'news', type: 'news', settings: { sources: [] }, grid: { x: 6, y: 24, w: 6, h: 10 } },
    {
      id: 'chart-2',
      type: 'chart',
      settings: { symbol: 'ETH/USDT', interval: '1h', nested: { log: true, scale: null } },
      grid: { x: 12, y: 24, w: 8, h: 10 },
    },
    { id: 'heatmap', type: 'liquidity-heatmap', settings: { from: 'a later screen' }, grid: { x: 20, y: 24, w: 4, h: 10 } },
  ],
};

const V1_CLASSIC: DeskWorkspaceV1 = { v: 1, preset: 'classic', order: ['markets', 'chart', 'book'], widths: { markets: 13.5, book: 16.5 } };
const V1_ADVANCED_MOVED: DeskWorkspaceV1 = {
  v: 1,
  preset: 'advanced',
  order: ['trades', 'chart', 'markets', 'book'],
  widths: { markets: 10, book: 22.25, trades: 18 },
};

const perpLayout = (id: string, desk: DeskWorkspaceV2, name = id) => ({ id, name, desk, savedAt: SAVED_AT });
/** A new desk's list: these presets as they ship, then `made` layouts of the person's own. */
const listOf = (presets: readonly DeskPerpPresetId[], made: number) => ({
  layouts: [
    ...presets.map((preset) => perpLayout(`preset-${preset}`, structuredClone(DESK_PERP_PRESETS[preset]))),
    ...Array.from({ length: made }, (_, i) => perpLayout(`own-${i}`, TEN_PANELS)),
  ],
  active: null,
});

const layout = (id: string, desk: unknown, name = id) => ({ id, name, symbol: 'BTC/USDT', interval: '15m', desk, savedAt: SAVED_AT });

describe('the free-form layout contract', () => {
  it('round-trips a 10-panel layout through JSON unchanged', () => {
    const value = { layouts: [layout('ten', TEN_PANELS, 'Ten panels')], active: 'ten', deleted: [], defaults: { spot: 'ten' } };
    const parsed = deskLayoutsValueSchema.parse(JSON.parse(JSON.stringify(value)));
    expect(parsed).toEqual(value);
    expect(deskLayoutsValueSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(value);
    expect((parsed.layouts[0]!.desk as DeskWorkspaceV2).panels).toHaveLength(10);
  });

  it('keeps a panel of an unknown type, with its settings, rather than dropping it', () => {
    const parsed = deskWorkspaceV2Schema.parse(TEN_PANELS);
    const unknown = parsed.panels.find((panel) => panel.id === 'heatmap');
    expect(unknown).toEqual(TEN_PANELS.panels[9]);
    expect(isKnownPanelType('liquidity-heatmap')).toBe(false);
    expect(isKnownPanelType('chart')).toBe(true);
    expect(readDeskWorkspace(TEN_PANELS).panels.map((panel) => panel.type)).toContain('liquidity-heatmap');
  });

  it('refuses a panel outside the grid, two panels on one cell, one id twice, and a runaway panel count', () => {
    const at = (grid: { x: number; y: number; w: number; h: number }) => ({ ...TEN_PANELS, panels: [{ ...TEN_PANELS.panels[0]!, grid }] });
    expect(deskWorkspaceV2Schema.safeParse(at({ x: 20, y: 0, w: 6, h: 4 })).success).toBe(false);
    expect(deskWorkspaceV2Schema.safeParse(at({ x: 0, y: 0, w: 0, h: 4 })).success).toBe(false);
    expect(deskWorkspaceV2Schema.safeParse(at({ x: 0.5, y: 0, w: 4, h: 4 })).success).toBe(false);
    const overlap = { ...TEN_PANELS, panels: [TEN_PANELS.panels[0]!, { ...TEN_PANELS.panels[1]!, grid: { x: 11, y: 0, w: 6, h: 4 } }] };
    expect(deskWorkspaceV2Schema.safeParse(overlap).success).toBe(false);
    const twice = { ...TEN_PANELS, panels: [TEN_PANELS.panels[0]!, { ...TEN_PANELS.panels[1]!, id: 'chart-1' }] };
    expect(deskWorkspaceV2Schema.safeParse(twice).success).toBe(false);
    const many = {
      ...TEN_PANELS,
      panels: Array.from({ length: DESK_PANELS_HARD_MAX + 1 }, (_, i) => ({
        id: `p${i}`,
        type: 'news',
        settings: {},
        grid: { x: 0, y: i, w: 1, h: 1 },
      })),
    };
    expect(deskWorkspaceV2Schema.safeParse(many).success).toBe(false);
  });

  it("keeps the perp desk's layouts as their own list, where a name the spot desk uses is free, each id and name once", () => {
    const perp = (id: string, name: string) => ({ id, name, desk: DESK_PERP_PRESETS.trade, savedAt: SAVED_AT });
    const parse = (layouts: unknown[], active: string | null = null) =>
      deskLayoutsValueSchema.safeParse({ layouts: [], active: null, deleted: [], perps: { layouts, active } }).success;
    expect(parse([perp('a', 'Trade'), perp('b', 'Scalp')], 'b')).toBe(true);
    expect(parse([perp('a', 'Trade'), perp('a', 'Scalp')])).toBe(false);
    expect(parse([perp('a', 'Trade'), perp('b', 'trade')])).toBe(false);
    expect(parse([perp('a', 'Trade')], 'b')).toBe(false);
  });

  it("keeps the venue Spot desk's layouts as a list of their own, beside the perp desk's, by the same rules (#12916)", () => {
    const perp = (id: string, name: string) => ({ id, name, desk: DESK_PERP_PRESETS.trade, savedAt: SAVED_AT });
    const perps = { layouts: [perp('a', 'Trade'), perp('b', 'Scalp')], active: 'b' };
    // A record stored before the Spot list existed reads exactly as it was stored, with no `spot` added.
    const before = { layouts: [], active: null, deleted: [], perps };
    expect(deskLayoutsValueSchema.parse(structuredClone(before))).toEqual(before);
    expect('spot' in deskLayoutsValueSchema.parse(structuredClone(before))).toBe(false);
    // Both lists: each its own, so one name and one id may be on both desks.
    const both = { ...before, spot: { layouts: [perp('a', 'Trade'), perp('c', 'Scalp')], active: 'c' } };
    expect(deskLayoutsValueSchema.parse(structuredClone(both))).toEqual(both);
    const spot = (layouts: unknown[], active: string | null = null) =>
      deskLayoutsValueSchema.safeParse({ ...before, spot: { layouts, active } }).success;
    expect(spot([perp('a', 'Trade'), perp('a', 'Scalp')])).toBe(false);
    expect(spot([perp('a', 'Trade'), perp('b', 'trade')])).toBe(false);
    expect(spot([perp('a', 'Trade')], 'b')).toBe(false);
    expect(deskLayoutsValueSchema.safeParse({ ...before, spot: { layouts: [perp('a', 'Trade')], active: null, extra: 1 } }).success).toBe(
      false,
    );
  });

  it("counts a Spot layout a person made, never the Spot desk's own presets (#12916)", () => {
    const empty = { layouts: [], active: null, deleted: [] };
    expect(DESK_SPOT_PRESET_IDS).toEqual(['trade', 'chart-focus']);
    expect(deskLayoutCount(deskLayoutsValueSchema.parse({ ...empty, spot: listOf(DESK_SPOT_PRESET_IDS, 0) }))).toBe(0);
    expect(deskLayoutCount(deskLayoutsValueSchema.parse({ ...empty, spot: listOf(DESK_SPOT_PRESET_IDS, 1) }))).toBe(1);
    const both = { ...empty, perps: listOf(DESK_PERP_PRESET_IDS, 2), spot: listOf(DESK_SPOT_PRESET_IDS, 1) };
    expect(deskLayoutCount(deskLayoutsValueSchema.parse(both))).toBe(3);
  });

  it("counts every layout but a desk's untouched presets, whatever deleted presets the list is short of (#13169)", () => {
    const empty = { layouts: [], active: null, deleted: [] };
    const count = (over: object) => deskLayoutCount(deskLayoutsValueSchema.parse({ ...empty, ...over }));
    for (const [field, presets] of [
      ['perps', DESK_PERP_PRESET_IDS],
      ['spot', DESK_SPOT_PRESET_IDS],
    ] as const) {
      // Every preset deleted, as many of the person's own made: each counts.
      expect(count({ [field]: listOf([], presets.length) })).toBe(presets.length);
      // One preset deleted and one made in its place: the one made counts, the presets kept don't.
      expect(count({ [field]: listOf(presets.slice(1), 1) })).toBe(1);
      // A preset arranged since counts; its markets and intervals are no arrangement.
      const [first, ...rest] = listOf(presets, 0).layouts;
      const moved = {
        ...first!,
        desk: { ...first!.desk, panels: first!.desk.panels.map((p, i) => (i === 0 ? { ...p, id: 'moved' } : p)), links: undefined },
      };
      expect(count({ [field]: { layouts: [moved, ...rest], active: null } })).toBe(1);
      const elsewhere = {
        ...first!,
        desk: {
          ...first!.desk,
          panels: first!.desk.panels.map((p) => (p.type === 'chart' ? { ...p, settings: { interval: '1h' } } : p)),
          links: { ...first!.desk.links!, groups: { green: { symbol: 'ETH-PERP', venue: 'venue', kind: 'perpetual' as const } } },
        },
      };
      expect(count({ [field]: { layouts: [elsewhere, ...rest], active: null } })).toBe(0);
      // A second copy of an untouched preset counts.
      expect(count({ [field]: { layouts: [...listOf(presets, 0).layouts, { ...first!, id: 'copy', name: 'Copy' }], active: null } })).toBe(
        1,
      );
    }
    // A preset of the perp desk alone is no preset on the Spot desk.
    expect(count({ spot: { layouts: [perpLayout('scanner', DESK_PERP_PRESETS.scanner)], active: null } })).toBe(1);
  });

  it('keeps a default layout per desk; a default naming no layout reads as none', () => {
    const value: DeskLayoutsValue = deskLayoutsValueSchema.parse({
      layouts: [layout('ten', TEN_PANELS), layout('classic', V1_CLASSIC)],
      active: null,
      deleted: [],
      defaults: { spot: 'classic', perps: 'ten', options: 'gone' },
    });
    expect(defaultLayoutFor(value, 'spot')?.id).toBe('classic');
    expect(defaultLayoutFor(value, 'perps')?.id).toBe('ten');
    expect(defaultLayoutFor(value, 'options')).toBeNull();
    expect(defaultLayoutFor(value, 'margin')).toBeNull();
  });
});

describe("today's layouts", () => {
  it('a stored v1 value parses exactly as it was stored, with no defaults added', () => {
    const stored = { layouts: [layout('classic', V1_CLASSIC), layout('moved', V1_ADVANCED_MOVED)], active: 'moved', deleted: [] };
    expect(deskLayoutsValueSchema.parse(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it('migrate to panels and back gives the same v1 desk (both presets, moved and resized)', () => {
    for (const v1 of [V1_CLASSIC, V1_ADVANCED_MOVED]) {
      const v2 = readDeskWorkspace(v1);
      expect(deskWorkspaceV2Schema.parse(v2)).toEqual(v2);
      expect(legacyDeskOf(v2)).toEqual(v1);
    }
  });

  it('the migration lays the v1 widgets out left to right in their order, chart taking the rest', () => {
    const v2 = readDeskWorkspace(V1_CLASSIC);
    expect(v2.panels.map((panel) => panel.type)).toEqual(['watchlist', 'chart', 'depth']);
    expect(v2.panels.map((panel) => panel.grid.x)).toEqual([0, v2.panels[0]!.grid.w, v2.panels[0]!.grid.w + v2.panels[1]!.grid.w]);
    expect(v2.panels.reduce((sum, panel) => sum + panel.grid.w, 0)).toBe(DESK_GRID_COLUMNS);
    expect(new Set(v2.panels.map((panel) => panel.grid.y))).toEqual(new Set([0]));
  });

  it('a v1 desk’s link groups carry over to its panels and back', () => {
    const btc = { symbol: 'BTC/USDT', venue: 'test-venue', kind: 'spot' as const };
    const linked: DeskWorkspaceV1 = {
      ...V1_CLASSIC,
      links: { members: { markets: 'red', chart: 'red', book: 'blue' }, groups: { red: btc, blue: btc } },
    };
    const v2 = readDeskWorkspace(linked);
    expect(deskWorkspaceV2Schema.parse(v2).links).toEqual({
      members: { markets: 'red', chart: 'red', book: 'blue' },
      groups: { red: btc, blue: btc },
    });
    expect(legacyDeskOf(v2)).toEqual(linked);
  });

  it('a free-form link names a panel on the desk, and its group carries a market', () => {
    const btc = { symbol: 'BTC/USDT', venue: 'test-venue', kind: 'spot' as const };
    const ok = { ...TEN_PANELS, links: { members: { 'chart-1': 'green', heatmap: 'green' }, groups: { green: btc } } };
    expect(deskWorkspaceV2Schema.parse(ok)).toEqual(ok);
    expect(deskWorkspaceV2Schema.safeParse({ ...ok, links: { members: { gone: 'green' }, groups: { green: btc } } }).success).toBe(false);
    expect(deskWorkspaceV2Schema.safeParse({ ...ok, links: { members: { 'chart-1': 'red' }, groups: { green: btc } } }).success).toBe(
      false,
    );
  });

  it('a v2 workspace already is one: read returns it as is', () => {
    expect(readDeskWorkspace(TEN_PANELS)).toBe(TEN_PANELS);
  });

  it('a free-form layout today’s desk cannot draw has no v1 form', () => {
    expect(legacyDeskOf(TEN_PANELS)).toBeNull();
    const v2 = readDeskWorkspace(V1_CLASSIC);
    const stacked = { ...v2, panels: v2.panels.map((panel, i) => (i === 2 ? { ...panel, grid: { ...panel.grid, y: 20 } } : panel)) };
    expect(legacyDeskOf(stacked)).toBeNull();
  });
});

/** The columns the order ticket waiting below the window takes. */
const BELOW: Record<string, number> = { trade: 6, scanner: 10, options: 6 };

describe("the perp desk's presets", () => {
  it('each round-trips through a saved layout and JSON unchanged, read as v2 as it is, with no v1 form', () => {
    expect(DESK_PERP_PRESET_IDS).toEqual(['trade', 'chart-focus', 'two-charts', 'scanner', 'pnl', 'options']);
    for (const id of DESK_PERP_PRESET_IDS) {
      const desk = DESK_PERP_PRESETS[id];
      expect(desk.preset).toBe(id);
      const layout = { id, name: id, symbol: 'BTC-PERP', interval: '1h', desk, savedAt: SAVED_AT };
      const back = deskLayoutSchema.parse(JSON.parse(JSON.stringify(deskLayoutSchema.parse(layout))));
      expect(back).toEqual(layout);
      expect(readDeskWorkspace(back.desk)).toEqual(desk);
      expect(legacyDeskOf(back.desk)).toBeNull();
    }
  });

  it('each tiles the 24 columns and its rows with no gap and no overlap, every panel linked', () => {
    for (const id of DESK_PERP_PRESET_IDS) {
      const desk = DESK_PERP_PRESETS[id];
      const cells = new Map<string, string>();
      for (const panel of desk.panels)
        for (let x = panel.grid.x; x < panel.grid.x + panel.grid.w; x += 1)
          for (let y = panel.grid.y; y < panel.grid.y + panel.grid.h; y += 1) cells.set(`${x}:${y}`, panel.id);
      // Trade's, Scanner's and Options' order ticket waits below the window, a window high, in the last column: an order
      // opens it over the desk (issues 13097, 13830).
      const below = [...cells.keys()].filter((cell) => Number(cell.split(':')[1]) >= DESK_PERP_ROWS);
      expect(below.length, id).toBe((BELOW[id] ?? 0) * DESK_PERP_ROWS);
      expect(cells.size - below.length, id).toBe(DESK_GRID_COLUMNS * DESK_PERP_ROWS);
      expect(Object.keys(desk.links?.members ?? {}).sort(), id).toEqual(desk.panels.map((p) => p.id).sort());
      expect(
        desk.panels.filter((p) => p.type === 'order-entry'),
        id,
      ).toHaveLength(1);
    }
    // Trade is the redesign's S01 (issue 13830): the account over the markets, the chart the whole height, the recent orders
    // over the positions in the last column, each half of it.
    expect(Object.fromEntries(DESK_PERP_PRESETS.trade.panels.map((p) => [p.id, p.grid]))).toEqual({
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 24 },
      orders: { x: 18, y: 0, w: 6, h: 12 },
      positions: { x: 18, y: 12, w: 6, h: 12 },
      order: { x: 18, y: 24, w: 6, h: 24 },
    });
  });

  it("a v1 desk may still name only the spot desk's two presets", () => {
    const v1 = { v: 1, order: ['markets', 'chart'], widths: { markets: 13.5 } };
    expect(deskWorkspaceV1Schema.safeParse({ ...v1, preset: 'classic' }).success).toBe(true);
    expect(deskWorkspaceV1Schema.safeParse({ ...v1, preset: 'trade' }).success).toBe(false);
  });
});
