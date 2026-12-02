/**
 * listOpen reads the mark gate. It does not invent a price, including 0.
 */

import { describe, expect, it } from 'vitest';
import { DOOR_MARKET_ID, DOOR_NOW, DOOR_USER_ID, positionsOver, storedPositionRow } from './testing/doors.js';
import { PositionService } from './position-service.js';
import { positionsWithFills } from './testing/position-reads.js';

describe('listOpen does not invent marks', () => {
  it('reads tryMarkForMarking and never writes a zero mark', async () => {
    const { service, marks, feed, queries } = positionsOver([storedPositionRow()]);
    // No quote: the row lists with a null mark and its reason, never '0', and nothing is written.
    const [dark] = await service.listOpen(DOOR_USER_ID);
    expect(dark!.markPrice).toBeNull();
    expect(dark!.fieldReasons?.markPrice).toBe('mark_missing');
    // A quote too old to mark with is unusable, still not '0'.
    marks.set({ marketId: DOOR_MARKET_ID, price: '51000', quality: 'mid', asOfMs: DOOR_NOW.getTime() - 24 * 3_600_000 });
    const [stale] = await service.listOpen(DOOR_USER_ID);
    expect(stale!.markPrice).toBeNull();
    expect(stale!.fieldReasons?.markPrice).toBe('mark_unusable');
    // A usable quote is what the row shows.
    feed('51000');
    const [lit] = await service.listOpen(DOOR_USER_ID);
    expect(lit!.markPrice).toBe('51000');
    expect(queries.every((q) => /^\s*SELECT/i.test(q))).toBe(true);
  });
});

describe('listOpen marks only from a labelled quote, whatever else it holds', () => {
  it('the fill figures it reads carry no mark: with fills and no quote the row is still dark', async () => {
    const stored = storedPositionRow();
    const { service, feed } = positionsWithFills(
      [stored],
      [{ position_id: stored.id, realized: null, closed: null, opened: '1', fees: '2' }],
    );
    const [dark] = await service.listOpen(DOOR_USER_ID);
    expect(dark).toMatchObject({ fees: '2', markPrice: null, unrealizedPnl: null });
    expect(dark!.fieldReasons?.markPrice).toBe('mark_missing');
    feed('51000');
    expect((await service.listOpen(DOOR_USER_ID))[0]).toMatchObject({ fees: '2', markPrice: '51000' });
  });

  it('a bare markPrice without a labelled quote is never used: dark, never that price and never 0', async () => {
    let bare = 0;
    const sql = Object.assign(
      (strings: TemplateStringsArray | readonly string[]) => {
        if (!Array.isArray(strings) || !('raw' in strings)) return strings;
        const text = (strings as TemplateStringsArray).join('?');
        if (/FROM trade\.positions p/.test(text)) return Promise.resolve([storedPositionRow()]);
        if (/FROM trade\.futures_order_fills/.test(text)) return Promise.resolve([]);
        return Promise.reject(new Error(`unexpected query ${text.slice(0, 80)}`));
      },
      { begin: () => Promise.reject(new Error('no transactions')) },
    );
    const service = new PositionService(sql as never, {} as never, {
      marks: {
        async markPrice() {
          bare += 1;
          return '51000';
        },
      },
      profitSource: null,
      now: () => DOOR_NOW,
    });
    const [row] = await service.listOpen(DOOR_USER_ID);
    expect(row!.markPrice).toBeNull();
    expect(row!.fieldReasons?.markPrice).toBe('mark_missing');
    expect(row!.unrealizedPnl).toBeNull();
    expect(bare).toBe(0);
  });
});
