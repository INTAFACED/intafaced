import { DESK_GRID_COLUMNS, DESK_PERP_ROWS, type DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { createLayout, withDesk, type Markets, type PerpLayouts } from './layouts';

export function whosTradingDesk(markets: Markets): DeskWorkspaceV2 {
  return {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    panels: [
      { id: 'asset', type: 'asset', settings: {}, grid: { x: 0, y: 0, w: 7, h: DESK_PERP_ROWS } },
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 7, y: 0, w: 12, h: 19 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 7, y: 19, w: 12, h: 5 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: DESK_PERP_ROWS } },
    ],
    links: {
      members: { asset: 'green', chart: 'green', positions: 'green', order: 'green' },
      groups: { green: { ...markets.desk } },
    },
  };
}

export function withWhosTradingLayout(held: PerpLayouts, name: string, markets: Markets): PerpLayouts {
  const made = createLayout(held, 'scratch', name, markets);
  return typeof made === 'string' ? held : withDesk(made, whosTradingDesk(markets));
}
