/**
 * Unit card — open/close positionUpdated must not invent unrealized PnL
 * 1. Promise: publishPositionUpdated hard-nulls unrealizedPnl; no nextFundingTimestamp
 * 2. Break: WS copies extras.unrealizedPnl or formatAmount of mark-entry
 * 3. Done bar: source has unrealizedPnl: null in the publish payload
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/position-service.ts
 * 6. RED: unrealizedPnl: extras?.unrealizedPnl
 * 7. Collision: none — #1931 pins liquidated tick-stores; this pins open/close fan-out
 */

import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { PositionService, type PositionRow } from './position-service.js';
import { memoryMarkBook } from './mark-source.js';
import { DOOR_NOW, storedPositionRow } from './testing/doors.js';

/** The one fan-out every open, close and margin move publishes through, called as the service calls it. */
async function published(row: PositionRow, extras?: { markPrice?: string | null; realizedPnl?: string | null }) {
  const bus = new MemoryEventBus('svc-trade');
  const service = new PositionService((() => Promise.reject(new Error('no sql'))) as never, {} as never, {
    marks: memoryMarkBook().source(),
    profitSource: null,
    now: () => DOOR_NOW,
    bus,
  });
  await (service as unknown as { publishPositionUpdated(r: PositionRow, e?: typeof extras): Promise<void> }).publishPositionUpdated(
    row,
    extras,
  );
  return bus.emitted('positionUpdated') as Array<Record<string, unknown>>;
}

const FIELDS = [
  'positionId',
  'userId',
  'marketId',
  'symbol',
  'status',
  'side',
  'contracts',
  'entryPrice',
  'markPrice',
  'notional',
  'leverage',
  'collateral',
  'unrealizedPnl',
  'realizedPnl',
  'liquidationPrice',
  'marginMode',
  'fundingPaid',
  'closingReason',
  'ts',
].sort();

describe('open/close positionUpdated does not invent unrealized PnL', () => {
  it('hard-nulls unrealizedPnl and does not emit nextFundingTimestamp', async () => {
    const rows = [
      storedPositionRow(),
      storedPositionRow({ side: 'short' }),
      storedPositionRow({ status: 'closing', closing_reason: 'trade.mark_missing' }),
      storedPositionRow({ status: 'closed', closed_at: DOOR_NOW }),
    ];
    // Whatever a caller hands it, a mark well off the entry included, the event never values the PnL.
    for (const row of rows) {
      for (const extras of [undefined, { markPrice: '51000' }, { markPrice: '51000', realizedPnl: '1000' }, { markPrice: null }]) {
        const events = await published(row, extras);
        expect(events).toHaveLength(1);
        const payload = (events[0] as { payload?: Record<string, unknown> }).payload ?? events[0]!;
        expect(payload.unrealizedPnl).toBeNull();
        expect(Object.keys(payload).sort()).toEqual(FIELDS);
        expect(payload).not.toHaveProperty('nextFundingTimestamp');
        expect(payload.markPrice).toBe(extras?.markPrice ?? null);
      }
    }
  });
});
