import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { PERPS_LIST, SPOT_LIST } from '../perps/markets-logic';
import { SPOT_PANEL_TYPES, type PerpPanelType } from '../perps/layouts';

export const SPOT_SEPARATE_BOOK_FROM = 1900;

export const SPOT_DESK_PANEL_TYPES = [
  ...SPOT_PANEL_TYPES,
  'depth',
  'tape',
  'scanner',
] as const satisfies readonly PerpPanelType[];

const PERPETUAL_ONLY: readonly string[] = ['pnl', 'closed-trades', 'option-chain', 'option-payoff'];
const PERPETUAL_FIGURES: readonly unknown[] = ['exposure', 'protection'];

const perpetualOnly = (panel: DeskPanel) =>
  PERPETUAL_ONLY.includes(panel.type) || PERPETUAL_FIGURES.includes(panel.settings.summitView);

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function spotWatchlist(panel: DeskPanel): DeskPanel {
  const tables = record(panel.settings.tables);
  const kept = tables?.[`watchlist:${PERPS_LIST}`];
  if (!tables || kept === undefined) return panel;
  const { [`watchlist:${PERPS_LIST}`]: _perps, ...rest } = tables;
  return { ...panel, settings: { ...panel.settings, tables: { ...rest, [`watchlist:${SPOT_LIST}`]: kept } as DeskPanel['settings'][string] } };
}

function spotScanner(panel: DeskPanel): DeskPanel {
  const scan = record(panel.settings.scan);
  const filters = record(scan?.filters);
  if (!scan || !filters) return panel;
  return { ...panel, settings: { ...panel.settings, scan: { ...scan, filters: { ...filters, kind: 'spot' } } as DeskPanel['settings'][string] } };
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

export function spotSummitDesk(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const panels = withoutPerpetualWing(desk).map((panel) =>
    panel.type === 'watchlist' ? spotWatchlist(panel) : panel.type === 'scanner' ? spotScanner(panel) : panel,
  );
  if (!desk.links) return { ...desk, panels };
  const members = Object.fromEntries(Object.entries(desk.links.members).filter(([id]) => panels.some((p) => p.id === id)));
  return { ...desk, panels, links: { ...desk.links, members } };
}
