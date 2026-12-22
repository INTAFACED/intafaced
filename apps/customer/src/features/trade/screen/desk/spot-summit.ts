import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { PERPS_LIST, SPOT_LIST } from '../perps/markets-logic';
import { PERP_PANEL_TYPES, SPOT_PANEL_TYPES, type DeskKind, type PerpPanelType } from '../perps/layouts';

export const SPOT_DESK_PANEL_TYPES = [...SPOT_PANEL_TYPES, 'depth', 'tape', 'scanner'] as const satisfies readonly PerpPanelType[];

export const widePanelTypesOf = (kind: DeskKind): readonly PerpPanelType[] => (kind === 'spot' ? SPOT_DESK_PANEL_TYPES : PERP_PANEL_TYPES);

const PERPETUAL_ONLY: readonly string[] = ['pnl', 'closed-trades', 'option-chain', 'option-payoff'];
const PERPETUAL_FIGURES: readonly unknown[] = ['exposure', 'protection'];

const perpetualOnly = (panel: DeskPanel) => PERPETUAL_ONLY.includes(panel.type) || PERPETUAL_FIGURES.includes(panel.settings.summitView);

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function spotWatchlist(panel: DeskPanel): DeskPanel {
  const tables = record(panel.settings.tables);
  const kept = tables?.[`watchlist:${PERPS_LIST}`];
  if (!tables || kept === undefined) return panel;
  const { [`watchlist:${PERPS_LIST}`]: _perps, ...rest } = tables;
  return {
    ...panel,
    settings: { ...panel.settings, tables: { ...rest, [`watchlist:${SPOT_LIST}`]: kept } as DeskPanel['settings'][string] },
  };
}

function spotScanner(panel: DeskPanel): DeskPanel {
  const scan = record(panel.settings.scan);
  const filters = record(scan?.filters);
  if (!scan || !filters) return panel;
  return {
    ...panel,
    settings: { ...panel.settings, scan: { ...scan, filters: { ...filters, kind: 'spot' } } as DeskPanel['settings'][string] },
  };
}

const overlaps = (a: DeskPanel['grid'], b: DeskPanel['grid']) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function freeId(panels: readonly DeskPanel[], base: string): string {
  let id = base;
  for (let n = 2; panels.some((panel) => panel.id === id); n += 1) id = `${base}-${n}`;
  return id;
}

function withoutPerpetualWing(desk: DeskWorkspaceV2): DeskPanel[] {
  const gone = desk.panels.filter(perpetualOnly);
  if (gone.length === 0) return desk.panels;
  const x = Math.min(...gone.map((p) => p.grid.x));
  const y = Math.min(...gone.map((p) => p.grid.y));
  const wing = { x, y, w: Math.max(...gone.map((p) => p.grid.x + p.grid.w)) - x, h: Math.max(...gone.map((p) => p.grid.y + p.grid.h)) - y };
  const area = gone.reduce((sum, p) => sum + p.grid.w * p.grid.h, 0);
  const crossed = desk.panels.some((panel) => !perpetualOnly(panel) && overlaps(panel.grid, wing));
  if (crossed || area !== wing.w * wing.h) return desk.panels;
  const kept = desk.panels.filter((panel) => !perpetualOnly(panel));
  return [...kept, { id: freeId(kept, 'asset'), type: 'asset', settings: {}, grid: wing }];
}

const LEAST_BOOK_ROWS = 6;

function withTradesUnderBook(panels: readonly DeskPanel[]): DeskPanel[] {
  const book = panels.find((panel) => panel.type === 'depth');
  if (!book || panels.some((panel) => panel.type === 'tape') || book.grid.h < 2 * LEAST_BOOK_ROWS) return [...panels];
  const trades = Math.max(LEAST_BOOK_ROWS, Math.floor(book.grid.h / 3));
  const kept = book.grid.h - trades;
  return [
    ...panels.map((panel) => (panel === book ? { ...panel, grid: { ...panel.grid, h: kept } } : panel)),
    { id: freeId(panels, 'tape'), type: 'tape', settings: {}, grid: { ...book.grid, y: book.grid.y + kept, h: trades } },
  ];
}

export function spotSummitDesk(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const panels = withTradesUnderBook(withoutPerpetualWing(desk)).map((panel) =>
    panel.type === 'watchlist' ? spotWatchlist(panel) : panel.type === 'scanner' ? spotScanner(panel) : panel,
  );
  if (!desk.links) return { ...desk, panels };
  const own = desk.links.members.order;
  const added = panels.filter((panel) => !desk.panels.some((was) => was.id === panel.id));
  const members = Object.fromEntries([
    ...Object.entries(desk.links.members).filter(([id]) => panels.some((panel) => panel.id === id)),
    ...(own ? added.map((panel) => [panel.id, own] as const) : []),
  ]);
  return { ...desk, panels, links: { ...desk.links, members } };
}
