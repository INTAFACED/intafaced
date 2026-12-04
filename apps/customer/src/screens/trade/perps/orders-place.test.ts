import { describe, expect, it } from 'vitest';
import { DESK_LAYOUTS_HARD_MAX, deskWorkspaceSchema } from '@intafaced/contracts/desk-layouts-preferences';
import { activeLayout, firstLayouts, treeOf, type Markets } from './layouts';
import { holdsOrders, ordersDesk, ordersPlaceOf, showingOrders } from './orders-place';

const markets: Markets = {
  desk: { symbol: 'ETH-PERP', venue: 'test', kind: 'perpetual' },
  other: { symbol: 'BTC-PERP', venue: 'test', kind: 'perpetual' },
};
const names = {
  trade: 'Trade',
  'chart-focus': 'Chart focus',
  'two-charts': 'Two charts',
  scanner: 'Scanner',
  pnl: 'P&L',
  options: 'Options',
};
const ID = `0x${'ab'.repeat(16)}`;

describe('the Orders place', () => {
  it('is the orders address with any view and filter, and a venue order’s address with its sheet', () => {
    expect(ordersPlaceOf('/trade/orders')).toEqual({ order: null });
    expect(ordersPlaceOf('/trade/orders?product=venue&view=open&side=sell')).toEqual({ order: null });
    expect(ordersPlaceOf('/trade/orders/')).toEqual({ order: null });
    expect(ordersPlaceOf(`/trade/orders/${ID}`)).toEqual({ order: ID });
    expect(ordersPlaceOf(`/trade/orders/${ID.toUpperCase().replace('0X', '0x')}`)).toEqual({ order: ID.toUpperCase().replace('0X', '0x') });
  });

  it('is no place of the desk’s elsewhere, nor for an engine order’s id or a broken one', () => {
    expect(ordersPlaceOf('/trade/futures')).toBeNull();
    expect(ordersPlaceOf('/trade/orders/3f2c1e5a-0000-4000-8000-000000000001')).toBeNull();
    expect(ordersPlaceOf('/trade/orders/0x1234')).toBeNull();
    expect(ordersPlaceOf('/trade/orders/%E0%A4%A')).toBeNull();
    expect(ordersPlaceOf(`/trade/orders/${ID}/fills`)).toBeNull();
  });
});

describe('the Orders layout', () => {
  it('is a workspace the desk keeps and draws: the Orders panel across it, the ticket at its end, on the desk’s market', () => {
    const desk = ordersDesk(markets);
    expect(deskWorkspaceSchema.safeParse(desk).success).toBe(true);
    expect(treeOf(desk)).not.toBeNull();
    expect(desk.panels.map((panel) => panel.type)).toEqual(['orders', 'order-entry']);
    expect(desk.links?.groups.green?.symbol).toBe('ETH-PERP');
    expect(holdsOrders(desk)).toBe(true);
  });

  it('is made once, shown, and found again rather than made a second time', () => {
    const first = firstLayouts(names, markets);
    expect(first.layouts.some((one) => holdsOrders(one.desk))).toBe(false);
    const shown = showingOrders(first, 'Orders', markets);
    expect(shown.layouts).toHaveLength(first.layouts.length + 1);
    expect(activeLayout(shown).name).toBe('Orders');
    expect(holdsOrders(activeLayout(shown).desk)).toBe(true);
    // Already shown: nothing changes. Moved away: the same layout is shown again, none made.
    expect(showingOrders(shown, 'Orders', markets)).toBe(shown);
    const away = { ...shown, active: first.active };
    const back = showingOrders(away, 'Orders', markets);
    expect(back.layouts).toHaveLength(shown.layouts.length);
    expect(back.active).toBe(shown.active);
  });

  it('with no room for another layout, shows the first that holds the panel at all', () => {
    const first = firstLayouts(names, markets);
    const filler = first.layouts.find((one) => one.id === 'chart-focus')!;
    const full = {
      layouts: [
        ...first.layouts,
        ...Array.from({ length: DESK_LAYOUTS_HARD_MAX - first.layouts.length }, (_, n) => ({ ...filler, id: `f-${n}`, name: `F ${n}` })),
      ],
      active: 'chart-focus',
    };
    const shown = showingOrders(full, 'Orders', markets);
    expect(shown.layouts).toHaveLength(DESK_LAYOUTS_HARD_MAX);
    expect(shown.active).toBe('trade');
  });
});
