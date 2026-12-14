import { describe, expect, it } from 'vitest';
import { APP_LINKS } from './app-links';
import { searchRooms } from './navigation';

describe('the Trade rooms the Trade dropdown listed, changed with the spine (project-state decision PR #4815)', () => {
  it('finds Markets, the workspace, Buy and sell, Convert, Orders, Positions and Journal, each its own room, from the header search', () => {
    const found = (words: string) => searchRooms(words, 'Personal').map((room) => room.path);
    expect(found('markets')).toContain('/trade');
    expect(found('perp')).toContain('/trade/futures');
    expect(found('buy')).toContain('/trade/buy');
    expect(found('convert')).toContain('/trade/convert');
    expect(found('order history')).toContain('/trade/orders');
    expect(found('positions')).toContain('/trade/positions');
    expect(found('journal')).toContain('/trade/journal');
  });

  it("opens the desk from the Trade tab, the phone bottom bar's Trade tab included, never an empty spot desk", () => {
    expect(APP_LINKS.trade).toBe('/trade/futures');
    expect(APP_LINKS.trade.startsWith('/trade/spot/'), APP_LINKS.trade).toBe(false);
  });
});
