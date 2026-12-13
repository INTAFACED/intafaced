import { describe, expect, it } from 'vitest';
import type { PrivatePositionUpdate } from './hub.js';
import {
  assertPrivatePositionWireHonest,
  encodePrivatePositionsSnapshotFrame,
  freezePrivatePositionUpdate,
} from './private-positions-payload-freeze.js';

function position(overrides: Partial<PrivatePositionUpdate> = {}): PrivatePositionUpdate {
  return {
    positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    userId: 'user-a',
    marketId: 'BTC-USDT-PERP',
    symbol: 'BTC/USDT:USDT',
    status: 'open',
    side: 'long',
    contracts: '2',
    entryPrice: '60000',
    markPrice: '60100',
    notional: '120200',
    leverage: '10',
    collateral: '12020',
    unrealizedPnl: '200',
    realizedPnl: '0',
    liquidationPrice: '54000',
    marginMode: 'cross',
    fundingPaid: '0',
    ts: '2026-07-31T00:00:00.000Z',
    ...overrides,
  };
}

describe('private positions payload freeze', () => {
  it('refuses a positions snapshot whose positions value is not an array, including an invented envelope key', () => {
    expect(() =>
      assertPrivatePositionWireHonest({
        channel: 'positions',
        type: 'snapshot',
        userId: 'user-a',
        positions: { blotter: true },
        inventedMid: '1',
      }),
    ).toThrow(/unknown position wire key inventedMid/);
    expect(() =>
      assertPrivatePositionWireHonest({
        channel: 'positions',
        type: 'snapshot',
        userId: 'user-a',
        positions: { blotter: true },
      }),
    ).toThrow(/positions snapshot must be an array/);
    expect(() =>
      assertPrivatePositionWireHonest({
        channel: 'positions',
        type: 'snapshot',
        userId: 'user-a',
        positions: [freezePrivatePositionUpdate(position())],
        inventedMid: '1',
      }),
    ).toThrow(/unknown position wire key inventedMid/);
    expect(() =>
      assertPrivatePositionWireHonest({
        channel: 'positions',
        type: 'snapshot',
        userId: 'user-a',
        positions: [{ ...freezePrivatePositionUpdate(position()), inventedMid: '1' }],
      }),
    ).toThrow(/unknown position wire key inventedMid/);
    expect(() => assertPrivatePositionWireHonest(JSON.parse(encodePrivatePositionsSnapshotFrame('user-a', [position()])))).not.toThrow();
  });
});
