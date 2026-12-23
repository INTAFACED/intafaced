import type { TradeDeskSnapshotPort } from '@intafaced/contracts/trade-desk-snapshot';
import type { PositionReader } from './waits.js';

/** Reads one position from the snapshot svc-trade makes of a person's own accounts. An account it does not list is unknown, never empty. */
export function snapshotPositions(desk: TradeDeskSnapshotPort): PositionReader {
  return async ({ userId, owner, symbol }) => {
    const read = await desk.read({ userId, since: new Date().toISOString() });
    if (read.state !== 'read') return 'unknown';
    const account = read.accounts.find((one) => (one.subAccount ?? one.owner).toLowerCase() === owner);
    if (!account) return 'unknown';
    const held = account.positions.find((one) => one.symbol === symbol);
    return held ? { side: held.side, size: held.size } : null;
  };
}
