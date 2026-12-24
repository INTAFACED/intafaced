import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { compareDecimal, decOrNull, ratio, str, sumOf } from '../../../data/decimal';
import { exposure, type Exposure } from '../../../shared/trace';
import { dec, marketCoin, type Decimal } from './deps';

export type DeskHolding = {
  asset: string;
  class?: 'cash' | 'crypto';
  amount: Decimal | null;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  share: Decimal | null;
  priceUsd?: Decimal | null;
  changeRatio?: Decimal | null;
};

export type DeskRow = DeskHolding & { held: boolean; positions: readonly VenuePosition[]; risk: Exposure };
export type DeskSort = 'usdValue' | 'net' | 'usdChange24h' | 'share';
export type DeskOrder = { sort: DeskSort; ascending: boolean };

const NO_POSITIONS: VenuePosition[] = [];

type OpenRead = { positions: VenuePosition[]; wallets: number; active: VenuePosition[] | null };

export function countedPositions(open: OpenRead | null, reading: { owner: boolean; launch: boolean }): VenuePosition[] | null {
  if (open === null) return null;
  if (reading.owner) return open.active;
  if (open.wallets > 0) return reading.launch ? open.positions : null;
  return reading.launch ? null : NO_POSITIONS;
}

export type HeldState = 'held' | 'none' | 'wallet' | 'reading' | 'unread';

export function heldState(
  row: Pick<DeskRow, 'amount' | 'positions'> | null,
  read: { wallet: boolean; complete: boolean; reading: boolean },
): HeldState {
  if (row && (row.positions.length > 0 || (row.amount !== null && dec(row.amount) !== 0n))) return 'held';
  if (read.wallet) return 'wallet';
  if (read.complete && row?.amount !== null) return 'none';
  return read.reading ? 'reading' : 'unread';
}

function positionsByCoin(positions: readonly VenuePosition[] | null): Map<string, VenuePosition[]> {
  const byCoin = new Map<string, VenuePosition[]>();
  for (const position of positions ?? []) {
    const coin = marketCoin(position.symbol);
    byCoin.set(coin, [...(byCoin.get(coin) ?? []), position]);
  }
  return byCoin;
}

export function deskRows(holdings: readonly DeskHolding[], positions: readonly VenuePosition[] | null, complete: boolean): DeskRow[] {
  const byCoin = positionsByCoin(positions);
  const known = new Set(holdings.map((row) => row.asset));
  const risk = (asset: string, value: Decimal | null) => exposure(value, positions === null ? null : (byCoin.get(asset) ?? []));
  const held: DeskRow[] = holdings.map((row) => ({
    ...row,
    held: true,
    positions: byCoin.get(row.asset) ?? [],
    risk: risk(row.asset, complete ? (row.usdValue ?? null) : null),
  }));
  const only: DeskRow[] = [...byCoin.keys()]
    .filter((asset) => !known.has(asset))
    .map((asset) => ({
      asset,
      class: 'crypto',
      amount: complete ? '0' : null,
      usdValue: complete ? '0' : null,
      usdChange24h: null,
      share: null,
      priceUsd: byCoin.get(asset)?.[0]?.markPrice ?? null,
      held: false,
      positions: byCoin.get(asset) ?? [],
      risk: risk(asset, complete ? '0' : null),
    }));
  return [...held, ...only];
}

const keyOf = (row: DeskRow, sort: DeskSort): Decimal | null => (sort === 'net' ? row.risk.net : (row[sort] ?? null));

export function sortRows(rows: readonly DeskRow[], { sort, ascending }: DeskOrder, cashLast: boolean): DeskRow[] {
  return [...rows].sort((a, b) => {
    if (cashLast && (a.class === 'cash') !== (b.class === 'cash')) return a.class === 'cash' ? 1 : -1;
    const x = keyOf(a, sort),
      y = keyOf(b, sort);
    if (x === null || y === null) return x === y ? a.asset.localeCompare(b.asset) : x === null ? 1 : -1;
    return (compareDecimal(x, y) ?? 0) * (ascending ? 1 : -1) || a.asset.localeCompare(b.asset);
  });
}

export type DeskTotals = { spot: Decimal | null; leveraged: Decimal | null; net: Decimal | null; impact: Decimal | null };

export function deskTotals(rows: readonly DeskRow[], unpriced: readonly string[] = []): DeskTotals {
  const counted = rows.filter((row) => !unpriced.includes(row.asset));
  const sum = (from: readonly DeskRow[], pick: (row: DeskRow) => Decimal | null) => {
    const values = from.map((row) => dec(pick(row)));
    return values.some((value) => value === null) ? null : str(sumOf(values.filter((value) => value !== null)));
  };
  const all = (pick: (row: DeskRow) => Decimal | null) => (counted.length === 0 && rows.length > 0 ? null : sum(counted, pick));
  const leftOut = rows.some((row) => unpriced.includes(row.asset) && row.positions.length > 0);
  return {
    spot: all((row) => row.risk.spot),
    leveraged: sum(rows, (row) => row.risk.leveraged),
    net: leftOut ? null : all((row) => row.risk.net),
    impact: all((row) => (row.held ? row.usdChange24h : row.risk.spot === null ? null : '0')),
  };
}

export type Allocation = {
  total: Decimal;
  cash: Decimal;
  spot: Decimal;
  margin: Decimal | null;
  parts: readonly { id: 'cash' | 'spot' | 'margin'; value: Decimal; basis: bigint; share: Decimal | null }[];
};

const BASIS = 10_000n;

export function allocation(
  valuation: { totalUsd: Decimal | null; cashUsd: Decimal | null; cryptoUsd: Decimal | null } | null,
  positions: readonly VenuePosition[] | null,
): Allocation | null {
  const total = dec(valuation?.totalUsd),
    cash = dec(valuation?.cashUsd),
    spot = dec(valuation?.cryptoUsd);
  if (total === null || cash === null || spot === null || total <= 0n || cash < 0n || spot < 0n) return null;
  // On isolated margin the open result stays in the position. On cross it is cash the next order may use.
  const margins =
    positions?.map((position) => {
      const [margin, result] = [dec(position.margin), position.marginMode === 'isolated' ? dec(position.unrealisedPnl) : 0n];
      return margin === null || result === null ? null : margin + result;
    }) ?? null;
  const used = margins === null || margins.some((value) => value === null) ? null : sumOf(margins.filter((value) => value !== null));
  const margin = used !== null && used > 0n && used <= cash ? used : null;
  const free = margin === null ? cash : cash - margin;
  const whole = free + spot + (margin ?? 0n);
  if (whole <= 0n) return null;
  const part = (id: 'cash' | 'spot' | 'margin', value: bigint) => ({
    id,
    value: str(value),
    basis: (value * BASIS) / whole,
    share: decOrNull(ratio(value, whole)),
  });
  return {
    total: str(total),
    cash: str(free),
    spot: str(spot),
    margin: margin === null ? null : str(margin),
    parts: [part('cash', free), part('spot', spot), ...(margin === null ? [] : [part('margin', margin)])],
  };
}

export function unrealised(positions: readonly VenuePosition[] | null): Decimal | null {
  if (!positions?.length) return null;
  const values = positions.map((position) => dec(position.unrealisedPnl));
  return values.some((value) => value === null) ? null : str(sumOf(values.filter((value) => value !== null)));
}

export function signedSize(positions: readonly VenuePosition[]): Decimal | null {
  const sizes = positions.map((position) => {
    const size = dec(position.size);
    return size === null ? null : position.side === 'short' ? -size : size;
  });
  return sizes.some((value) => value === null) ? null : str(sumOf(sizes.filter((value) => value !== null)));
}
