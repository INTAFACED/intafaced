import { describe, expect, it } from 'vitest';
import { APP_LINKS } from './app-links';
import { findRoom, resolveAlias, searchRooms } from './navigation';
import { TRADE_HISTORY_HREF, TRADE_HISTORY_PATH } from '../shared/trade-history';
import { TILES } from '../features/more/screen/tiles';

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

  // Catches: Trade history dropping out of search, its alias pointing at a view without the fills table, or its More tile going missing; rooms and tiles are plain data and no type ties them to that view.
  it('names one Trade history screen, found by "trade history" and "fills", opening the fills table and listed in More (#16171)', () => {
    const found = (words: string) => searchRooms(words, 'Personal').map((room) => room.path);
    expect(found('trade history')).toContain(TRADE_HISTORY_PATH);
    expect(found('fills')).toContain(TRADE_HISTORY_PATH);
    const room = findRoom(TRADE_HISTORY_PATH)!;
    expect(room.door).toBe('Trade');
    expect(resolveAlias(room, TRADE_HISTORY_PATH)).toBe('/money/activity?view=trades');
    expect(TILES.filter((tile) => tile.section === 'Your trading').map((tile) => tile.href)).toContain(TRADE_HISTORY_HREF);
  });

  it("opens the markets list from the Trade tab, the phone bottom bar's Trade tab included, never a desk (#16126)", () => {
    expect(APP_LINKS.trade).toBe('/trade');
    expect(APP_LINKS.trade.startsWith('/trade/spot/'), APP_LINKS.trade).toBe(false);
  });
});
