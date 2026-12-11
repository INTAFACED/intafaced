import { DESK_GRID_COLUMNS, DESK_PERP_ROWS, type DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { createLayout, withDesk, type Markets, type PerpLayouts } from './layouts';

/**
 * The spot desk's Who's trading layout, where `?open=whos-trading` opens a spot pair (`/trade/analytics/:pair` forwards
 * there): the asset panel the whole height of the desk at its start, so every Who's trading figure is in view, then the
 * chart over the positions, and the order ticket in the column at its end. The futures desk opens the same tab on its
 * Scanner layout, a preset the spot desk has not.
 */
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

/** The layouts with a new Who's trading layout shown; as they were when no other layout fits. */
export function withWhosTradingLayout(held: PerpLayouts, name: string, markets: Markets): PerpLayouts {
  const made = createLayout(held, 'scratch', name, markets);
  return typeof made === 'string' ? held : withDesk(made, whosTradingDesk(markets));
}
