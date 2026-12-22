import { describe, expect, it } from 'vitest';
import { drawable, orderColour, readLayouts } from '../perps/layouts';
import { summitDesk, type Plan } from '../summit/desk-plan';
import { SPOT_DESK_PANEL_TYPES, spotSummitDesk } from './spot-summit';

const market = { symbol: 'A-USDC', kind: 'spot', venue: 'test' } as const;
const others = [...'BCDEFGHIJKLMNOPQ'].map((symbol) => `${symbol}-USDC`);
const planAt = (width: number, plan: Plan) => spotSummitDesk(summitDesk({ market, others, width, plan }));
const WIDTHS = [1024, 1239, 1240, 1440, 1649, 1650, 1900, 2350, 2560, 2999, 3000, 5120];

describe('the Summit workspace on a spot market', () => {
  // Catches: a hole or overlap left where the perpetual wing was, or a layout the saved record then refuses.
  it.each(WIDTHS)('covers every cell once and survives being saved at %i', (width) => {
    for (const plan of ['trade', 'focus', 'timeframes', 1, 4, 8] as const) {
      const desk = planAt(width, plan);
      expect(drawable(desk), String(plan)).toBe(true);
      const saved = { active: 'summit', layouts: [{ name: 'Summit', id: 'summit', desk }] };
      expect(readLayouts(JSON.stringify(saved), () => null)).toEqual(saved);
      expect(desk.panels.filter((panel) => !SPOT_DESK_PANEL_TYPES.some((type) => type === panel.type))).toEqual([]);
      expect(desk.panels.filter((panel) => ['exposure', 'protection'].includes(String(panel.settings.summitView)))).toEqual([]);
    }
  });

  // Catches: a laptop's spot desk with no market trades, as Summit itself draws them only from 1900 wide.
  it.each(WIDTHS)('shows chart, book, trades, ticket, balances and orders on one market at %i', (width) => {
    const desk = planAt(width, 'trade');
    const own = orderColour(desk);
    for (const type of ['chart', 'depth', 'tape', 'order-entry', 'account', 'positions']) {
      const panel = desk.panels.find((one) => one.type === type);
      expect(panel, type).toBeDefined();
      expect(desk.links?.members[panel!.id], type).toBe(own);
    }
  });
});
