import type { HomeTilesValue } from '@intafaced/contracts/home-tiles-preferences';

const HOME_TILES = ['started', 'work', 'markets', 'activity'] as const;
export type HomeTileId = (typeof HOME_TILES)[number];
export type HomePanelId = Exclude<HomeTileId, 'started'>;
const HOME_PANELS: readonly HomePanelId[] = ['work', 'markets', 'activity'];

const isPanel = (id: string): id is HomePanelId => (HOME_PANELS as readonly string[]).includes(id);

export function orderedPanels(layout: HomeTilesValue | null): HomePanelId[] {
  const order = [...new Set((layout?.order ?? []).filter(isPanel))];
  HOME_PANELS.forEach((id, at) => {
    if (order.includes(id)) return;
    const before = HOME_PANELS.slice(0, at).findLast((prev) => order.includes(prev));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  return order;
}

const withStarted = (panels: readonly HomePanelId[]): HomeTileId[] => panels.flatMap((id) => (id === 'work' ? ['started', id] : [id]));

export function orderedTiles(layout: HomeTilesValue | null): HomeTileId[] {
  return withStarted(orderedPanels(layout));
}

export function isHidden(layout: HomeTilesValue | null, id: HomeTileId): boolean {
  return (layout?.hidden ?? []).includes(id);
}

export function withHidden(layout: HomeTilesValue | null, id: HomeTileId, hidden: boolean): HomeTilesValue {
  const rest = (layout?.hidden ?? []).filter((entry) => entry !== id);
  return { order: layout?.order ?? [], hidden: hidden ? [...rest, id] : rest };
}

export function canMove(layout: HomeTilesValue | null, id: HomePanelId, step: -1 | 1): boolean {
  return orderedPanels(layout)[orderedPanels(layout).indexOf(id) + step] !== undefined;
}

export function moved(layout: HomeTilesValue | null, id: HomePanelId, step: -1 | 1): HomeTilesValue {
  const order = orderedPanels(layout);
  const at = order.indexOf(id);
  const passed = order[at + step];
  if (passed !== undefined) [order[at], order[at + step]] = [passed, id];
  return { order: withStarted(order), hidden: layout?.hidden ?? [] };
}
