import { div, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import { lockHolders, type PositionMargin, type VenueRow } from './where-it-sits';

interface TileAmount {
  asset: string;
  amount: string;
}

export interface TileInput {
  venue: readonly VenueRow[] | null;
  wallet: readonly TileAmount[] | null;
  partner: readonly { asset: string; amount: string | null }[] | null | 'none';
  moving: readonly TileAmount[] | null;
  priceOf: (asset: string) => string | null;
}

export interface Tile {
  known: boolean;
  valueUsd: string | null;
  unpriced: string[];
  any: boolean;
  missing?: Array<'wallet' | 'venue' | 'partner'>;
}

export interface LockedPart {
  asset: string;
  amount: string;
  orders?: number;
  positions?: readonly PositionMargin[];
  /** The margin the positions use, where what is locked falls short of it. */
  uses?: string;
  /** `kept-back` and `set-aside` are what the venue holds for the positions beyond their margin: from withdrawals only, or for any use. */
  kind: 'in-orders' | 'collateral' | 'kept-back' | 'set-aside' | 'stake' | 'delegated' | 'unstaking' | 'locked';
}

export interface Tiles {
  withdrawable: Tile;
  locked: Tile;
  moving: Tile;
  lockedParts: LockedPart[];
  shares: { withdrawable: string | null; locked: string | null; moving: string | null } | null;
}

const isPositive = (amount: string) => {
  try {
    return parseAmount(amount) > 0n;
  } catch {
    return false;
  }
};

function tileOf(amounts: readonly TileAmount[] | null, priceOf: TileInput['priceOf']): Tile {
  if (amounts === null) return { known: false, valueUsd: null, unpriced: [], any: false };
  let sum = 0n;
  let priced = false;
  const unpriced = new Set<string>();
  let any = false;
  for (const { asset, amount } of amounts) {
    if (!isPositive(amount)) continue;
    any = true;
    const price = priceOf(asset);
    if (price === null) {
      unpriced.add(asset);
      continue;
    }
    sum += mul(parseAmount(amount), parseAmount(price), 'half-up');
    priced = true;
  }
  return { known: true, valueUsd: priced || !any ? formatAmount(sum) : null, unpriced: [...unpriced], any };
}

function lockedPartsOf(rows: readonly VenueRow[]): LockedPart[] {
  const parts: LockedPart[] = [];
  for (const row of rows) {
    if (!isPositive(row.locked)) continue;
    const { margin, beyond, byOrders, rest, uses } = lockHolders(row);
    const positions = row.marginFor?.positions.length ? { positions: row.marginFor.positions, ...(uses === null ? {} : { uses }) } : {};
    if (!row.split) {
      if (isPositive(byOrders)) parts.push({ asset: row.asset, amount: byOrders, kind: 'in-orders', orders: row.orders.length });
      if (isPositive(margin)) parts.push({ asset: row.asset, amount: margin, kind: 'collateral', ...positions });
      if (isPositive(beyond)) parts.push({ asset: row.asset, amount: beyond, kind: 'kept-back' });
      if (isPositive(rest)) parts.push({ asset: row.asset, amount: rest, kind: 'locked' });
      continue;
    }
    const named: Array<[LockedPart['kind'], string | undefined]> = [
      ['in-orders', row.split.inOrders],
      ['collateral', margin],
      ['set-aside', beyond],
      ['stake', row.split.stake],
      ['delegated', row.split.delegated],
      ['unstaking', row.split.unstaking],
    ];
    for (const [kind, amount] of named) {
      if (amount === undefined || !isPositive(amount)) continue;
      parts.push({ asset: row.asset, amount, kind, ...(kind === 'collateral' ? positions : {}) });
    }
  }
  return parts;
}

export function tilesOf({ venue, wallet, partner, moving, priceOf }: TileInput): Tiles {
  const partnerRows = partner === 'none' ? [] : partner;
  const answered = venue !== null || wallet !== null || (partnerRows !== null && partner !== 'none');
  const withdrawable: Tile = answered
    ? {
        ...tileOf(
          [
            ...(venue ?? []).map((row) => ({ asset: row.asset, amount: row.withdrawable })),
            ...(wallet ?? []).map((row) => ({ ...row })),
            ...(partnerRows ?? []).flatMap((row) => (row.amount === null ? [] : [{ asset: row.asset, amount: row.amount }])),
          ],
          priceOf,
        ),
        missing: [
          ...(wallet === null ? ['wallet' as const] : []),
          ...(venue === null ? ['venue' as const] : []),
          ...(partnerRows === null || partnerRows.some((row) => row.amount === null) ? ['partner' as const] : []),
        ],
      }
    : { ...tileOf(null, priceOf), missing: [] };
  const locked = tileOf(venue === null ? null : venue.map((row) => ({ asset: row.asset, amount: row.locked })), priceOf);
  const movingTile = tileOf(moving, priceOf);
  const value = (tile: Tile) => (tile.known && tile.valueUsd !== null ? parseAmount(tile.valueUsd) : null);
  const values = { withdrawable: value(withdrawable), locked: value(locked), moving: value(movingTile) };
  const total = Object.values(values).reduce<bigint>((sum, v) => sum + (v ?? 0n), 0n);
  const share = (v: bigint | null) => (v === null ? null : formatAmount(div(v, total, 'half-up')));
  return {
    withdrawable,
    locked,
    moving: movingTile,
    lockedParts: venue === null ? [] : lockedPartsOf(venue),
    shares: total > 0n ? { withdrawable: share(values.withdrawable), locked: share(values.locked), moving: share(values.moving) } : null,
  };
}
