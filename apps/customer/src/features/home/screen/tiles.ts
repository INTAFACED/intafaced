import type { HomeTilesValue } from '@intafaced/contracts/home-tiles-preferences';

export const HOME_TILES = [
  { id: 'started', column: 'side', pro: true },
  { id: 'work', column: 'main', pro: true },
  { id: 'holdings', column: 'main', pro: true },
  { id: 'markets', column: 'main', pro: true },
  { id: 'movers', column: 'main', pro: false },
  { id: 'activity', column: 'main', pro: true },
  { id: 'learn', column: 'main', pro: false },
  { id: 'your-crypto', column: 'side', pro: false },
  { id: 'watchlist', column: 'side', pro: false },
] as const;
export type HomeTileId = (typeof HOME_TILES)[number]['id'];
const HOME_TILE_IDS: readonly HomeTileId[] = HOME_TILES.map((tile) => tile.id);

const known = (id: string): id is HomeTileId => (HOME_TILE_IDS as readonly string[]).includes(id);

const SHIPPED: Record<'simple' | 'pro', readonly HomeTileId[]> = {
  simple: HOME_TILE_IDS,
  pro: ['started', 'work', 'holdings', 'activity', 'markets', 'movers', 'learn', 'your-crypto', 'watchlist'],
};

export function orderedTiles(layout: HomeTilesValue | null, mode: 'simple' | 'pro' = 'simple'): HomeTileId[] {
  const order = [...new Set((layout?.order ?? []).filter(known))];
  const shipped = SHIPPED[mode];
  shipped.forEach((id, at) => {
    if (order.includes(id)) return;
    const before = shipped.slice(0, at).findLast((prev) => order.includes(prev));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  return order;
}

export function isHidden(layout: HomeTilesValue | null, id: HomeTileId): boolean {
  return (layout?.hidden ?? []).includes(id);
}

export function shownTiles(layout: HomeTilesValue | null, mode: 'simple' | 'pro', column?: 'main' | 'side'): HomeTileId[] {
  return orderedTiles(layout, mode).filter((id) => {
    const tile = HOME_TILES.find((entry) => entry.id === id);
    if (!tile || isHidden(layout, id)) return false;
    return mode === 'pro' ? tile.pro : column === undefined || tile.column === column;
  });
}

export function withHidden(layout: HomeTilesValue | null, id: HomeTileId, hidden: boolean): HomeTilesValue {
  const rest = (layout?.hidden ?? []).filter((entry) => entry !== id);
  return { order: layout?.order ?? [], hidden: hidden ? [...rest, id] : rest };
}

function samePlace(a: HomeTileId, b: HomeTileId, mode: 'simple' | 'pro'): boolean {
  const first = HOME_TILES.find((tile) => tile.id === a);
  const second = HOME_TILES.find((tile) => tile.id === b);
  if (!first || !second) return false;
  return mode === 'pro' && first.pro ? second.pro : first.column === second.column;
}

function target(order: readonly HomeTileId[], id: HomeTileId, step: -1 | 1, mode: 'simple' | 'pro'): number {
  for (let at = order.indexOf(id) + step; at >= 0 && at < order.length; at += step) {
    if (samePlace(id, order[at] as HomeTileId, mode)) return at;
  }
  return -1;
}

export function canMove(layout: HomeTilesValue | null, id: HomeTileId, step: -1 | 1, mode: 'simple' | 'pro' = 'simple'): boolean {
  return target(orderedTiles(layout, mode), id, step, mode) >= 0;
}

export function moved(layout: HomeTilesValue | null, id: HomeTileId, step: -1 | 1, mode: 'simple' | 'pro' = 'simple'): HomeTilesValue {
  const order = orderedTiles(layout, mode);
  const at = order.indexOf(id);
  const to = target(order, id, step, mode);
  if (at < 0 || to < 0) return { order: layout?.order ?? [], hidden: layout?.hidden ?? [] };
  [order[at], order[to]] = [order[to] as HomeTileId, order[at] as HomeTileId];
  return { order, hidden: layout?.hidden ?? [] };
}
