/**
 * Unit card — open/close positionUpdated must not invent unrealized PnL
 * 1. Promise: the private positionUpdated payload hard-nulls unrealizedPnl and carries no nextFundingTimestamp
 * 2. Break: the update copies an unrealised figure from extras or values mark − entry
 * 3. Done bar: positionUpdatedPayload (what every open, close and margin publish sends) answers unrealizedPnl null
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/position-service.ts
 */

import { describe, expect, it } from 'vitest';
import { positionUpdatedPayload } from './position-service.js';
import { storedPositionRow } from './testing/doors.js';

const TS = '2026-09-03T00:00:00.000Z';

describe('open/close positionUpdated does not invent unrealized PnL', () => {
  it('hard-nulls unrealizedPnl whatever mark the update carries', () => {
    for (const side of ['long', 'short'] as const) {
      for (const status of ['open', 'closing', 'closed', 'liquidated'] as const) {
        const row = storedPositionRow({ side, status });
        expect(positionUpdatedPayload(row, TS).unrealizedPnl, `${side} ${status}`).toBeNull();
        // A mark far from entry is passed through as the mark, never valued into an unrealised figure.
        const marked = positionUpdatedPayload(row, TS, { markPrice: '51000', realizedPnl: '12' });
        expect(marked).toMatchObject({ markPrice: '51000', realizedPnl: '12', unrealizedPnl: null });
      }
    }
  });

  it('an unrealised figure cannot be handed to the update', () => {
    const extras = { markPrice: '51000', unrealizedPnl: '1000' };
    // @ts-expect-error positionUpdatedPayload's extras have no unrealizedPnl slot.
    const typed: Parameters<typeof positionUpdatedPayload>[2] = { unrealizedPnl: '1000' };
    expect(positionUpdatedPayload(storedPositionRow(), TS, extras).unrealizedPnl).toBeNull();
    expect(positionUpdatedPayload(storedPositionRow(), TS, typed).unrealizedPnl).toBeNull();
  });

  it('does not emit nextFundingTimestamp', () => {
    const payload = positionUpdatedPayload(storedPositionRow(), TS, { markPrice: '51000' });
    expect(payload).not.toHaveProperty('nextFundingTimestamp');
    expect(Object.keys(payload).sort()).toEqual(
      [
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
      ].sort(),
    );
  });
});
