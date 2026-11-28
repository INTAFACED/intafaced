/**
 * Present fills unrealised PnL from the mark the service actually read.
 * A missing mark stays null with a reason. It is never a hardcoded 0.
 */

import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { DOOR_USER_ID, positionsOver, storedPositionRow } from './testing/doors.js';
import { positionPercentage, presentPosition } from './position-service.js';
import { unrealizedPnl } from './liquidation-planner.js';

describe('position present values unrealised PnL from the mark', () => {
  it('uses the close planner helper and does not hard-null or invent 0', async () => {
    // A long of 1 at 50000 with 5000 initial margin, marked at 51000: +1000, which is 20% of initial margin.
    const long = positionsOver([storedPositionRow({ contract_size: '0.01' })]);
    long.feed('51000');
    const [lit] = await long.service.listOpen(DOOR_USER_ID);
    expect(lit).toMatchObject({ markPrice: '51000', unrealizedPnl: '1000', percentage: '20', contractSize: '0.01' });
    // The same row, short, at 51000: a loss, not a zero.
    const short = positionsOver([storedPositionRow({ side: 'short' })]);
    short.feed('51000');
    const [loss] = await short.service.listOpen(DOOR_USER_ID);
    expect(loss).toMatchObject({ unrealizedPnl: '-1000', percentage: '-20', contractSize: null });
    expect(loss!.fieldReasons?.contractSize).toBe('contract_size_not_recorded');
    // No mark: null with its reason, never '0'.
    const dark = positionsOver([storedPositionRow()]);
    const [none] = await dark.service.listOpen(DOOR_USER_ID);
    expect(none).toMatchObject({ markPrice: null, unrealizedPnl: null, percentage: null });
    expect(none!.fieldReasons).toMatchObject({ unrealizedPnl: 'mark_missing', percentage: 'mark_missing' });
  });
});

describe('presentPosition values every open row from the mark it is handed', () => {
  it('unrealised PnL and percentage are the planner helpers at that mark, contract size is the recorded one', () => {
    for (const side of ['long', 'short'] as const) {
      for (const mark of ['51000', '50000', '49000.5']) {
        const row = storedPositionRow({ side, contract_size: '0.01' });
        const wire = presentPosition(row, { markPrice: mark });
        const expected = unrealizedPnl(side, amt(row.size), amt(row.entry_price), amt(mark));
        expect(wire.unrealizedPnl, `${side}@${mark}`).toBe(formatAmount(expected));
        expect(wire.percentage, `${side}@${mark}`).toBe(formatAmount(positionPercentage(expected, amt(row.margin_initial))));
        expect(wire.contractSize).toBe('0.01');
        expect(wire.fieldReasons).not.toHaveProperty('unrealizedPnl');
        expect(wire.fieldReasons).not.toHaveProperty('percentage');
        expect(wire.fieldReasons).not.toHaveProperty('contractSize');
      }
    }
    // A mark at the entry is a computed zero, not an invented one: off the entry it moves.
    expect(presentPosition(storedPositionRow(), { markPrice: '50000' }).unrealizedPnl).toBe('0');
    expect(presentPosition(storedPositionRow(), { markPrice: '50001' }).unrealizedPnl).toBe('1');
    // No mark handed: null with its reason, never '0'.
    const unread = presentPosition(storedPositionRow());
    expect(unread).toMatchObject({ unrealizedPnl: null, percentage: null });
    expect(unread.fieldReasons).toMatchObject({ unrealizedPnl: 'mark_not_read', percentage: 'mark_not_read' });
  });
});
