import type { PrivatePositionUpdate } from './hub.js';

export type PrivatePositionWirePayload = PrivatePositionUpdate & { readonly channel: 'positions' };

export function freezePrivatePositionUpdate(update: PrivatePositionUpdate): PrivatePositionWirePayload {
  const payload: PrivatePositionWirePayload = {
    channel: 'positions',
    positionId: update.positionId,
    userId: update.userId,
    marketId: update.marketId,
    symbol: update.symbol,
    status: update.status,
    side: update.side,
    contracts: update.contracts,
    entryPrice: update.entryPrice,
    markPrice: update.markPrice,
    notional: update.notional,
    leverage: update.leverage,
    collateral: update.collateral,
    unrealizedPnl: update.unrealizedPnl,
    realizedPnl: update.realizedPnl,
    liquidationPrice: update.liquidationPrice,
    marginMode: update.marginMode,
    fundingPaid: update.fundingPaid,
    ts: update.ts,
  };
  if (update.closingReason !== undefined) {
    return { ...payload, closingReason: update.closingReason };
  }
  return payload;
}

export function encodePrivatePositionFrame(update: PrivatePositionUpdate): string {
  return JSON.stringify(freezePrivatePositionUpdate(update));
}

export function encodePrivatePositionsSnapshotFrame(userId: string, positions: readonly PrivatePositionUpdate[]): string {
  return JSON.stringify({
    channel: 'positions',
    type: 'snapshot',
    userId,
    positions: positions.map((row) => freezePrivatePositionUpdate(row)),
  });
}
