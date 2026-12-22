import { dec, str, sumOf, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import type { PnlFigure } from './pnl-model';

export type Part = { kind: 'value'; usd: Decimal } | { kind: 'none' } | { kind: 'unknown'; known?: KnownPart };

export const NONE: Part = { kind: 'none' };
export const UNKNOWN: Part = { kind: 'unknown' };

export function partOf(usd: Decimal | null, any: boolean): Part {
  if (usd !== null) return { kind: 'value', usd };
  return any ? UNKNOWN : NONE;
}

export function plus(a: Part, b: Part): Part {
  if (a.kind === 'unknown' || b.kind === 'unknown') return UNKNOWN;
  if (a.kind === 'none') return b;
  if (b.kind === 'none') return a;
  return { kind: 'value', usd: str((dec(a.usd) ?? 0n) + (dec(b.usd) ?? 0n)) };
}

export interface KnownSoFar {
  readonly usd: Decimal;
  readonly known: number;
  readonly of: number;
}

export function knownSoFar(parts: readonly Part[]): KnownSoFar | null {
  const counted = parts.filter((part) => part.kind !== 'none');
  const known = counted.flatMap((part) => (part.kind === 'value' ? [dec(part.usd) ?? 0n] : []));
  if (known.length === 0 || known.length === counted.length) return null;
  return { usd: str(sumOf(known)), known: known.length, of: counted.length };
}

/** The known part of a figure whose whole is unknown. It says how many coins it covers only when it is exactly their sum. */
export interface KnownPart {
  readonly usd: Decimal;
  readonly coins: KnownSoFar | null;
}

export function knownPart(figure: PnlFigure, parts: readonly Part[] = []): KnownPart | null {
  if (figure.kind !== 'unknown' || figure.known === undefined) return null;
  const coins = knownSoFar(parts);
  return { usd: figure.known, coins: coins !== null && dec(coins.usd) === dec(figure.known) ? coins : null };
}

export function partOfFigure(figure: PnlFigure, parts: readonly Part[] = []): Part {
  if (figure.kind !== 'unknown') return figure.kind === 'none' ? NONE : { kind: 'value', usd: figure.usd };
  const known = knownPart(figure, parts);
  return known === null ? UNKNOWN : { kind: 'unknown', known };
}

export interface CoinResult {
  readonly coin: string;
  readonly realised: Part;
  readonly unrealised: Part;
  readonly total: Part;
  readonly rank: 'best' | 'worst' | null;
  readonly share: number | null;
}

export interface CoinInputs {
  readonly assets: readonly { asset: string; unrealisedUsd: Decimal | null; reason: string | null }[];
  readonly sales: readonly { assetId: string; realizedUsd: Decimal | null; counted: 'all' | 'part' | 'none' }[];
  readonly perpsOpen: readonly { coin: string; unrealisedUsd: Decimal }[];
  readonly perpsClosed: readonly { coin: string; realisedUsd: Decimal }[];
}

const abs = (value: Scaled) => (value < 0n ? -value : value);

export function coinResults({ assets, sales, perpsOpen, perpsClosed }: CoinInputs): CoinResult[] {
  const rows = new Map<string, { realised: Part; unrealised: Part }>();
  const at = (coin: string) => {
    const row = rows.get(coin) ?? { realised: NONE, unrealised: NONE };
    rows.set(coin, row);
    return row;
  };
  for (const a of assets) {
    if (a.reason === 'not_counted') continue;
    const row = at(a.asset);
    row.unrealised = plus(row.unrealised, partOf(a.unrealisedUsd, true));
  }
  for (const sale of sales) {
    if (sale.counted === 'none') continue;
    const row = at(sale.assetId);
    row.realised = plus(row.realised, partOf(sale.realizedUsd, true));
  }
  for (const p of perpsOpen) {
    const row = at(p.coin);
    row.unrealised = plus(row.unrealised, { kind: 'value', usd: p.unrealisedUsd });
  }
  for (const c of perpsClosed) {
    const row = at(c.coin);
    row.realised = plus(row.realised, { kind: 'value', usd: c.realisedUsd });
  }
  const list = [...rows].map(([coin, row]) => ({ coin, ...row, total: plus(row.realised, row.unrealised) }));
  const known = list.flatMap((row) => (row.total.kind === 'value' ? [dec(row.total.usd) ?? 0n] : []));
  const top = known.reduce((most, value) => (abs(value) > most ? abs(value) : most), 0n);
  const high = known.length > 1 ? known.reduce((a, b) => (b > a ? b : a)) : null;
  const low = known.length > 1 ? known.reduce((a, b) => (b < a ? b : a)) : null;
  const value = (part: Part) => (part.kind === 'value' ? (dec(part.usd) ?? 0n) : null);
  return list
    .map((row) => {
      const total = value(row.total);
      return {
        ...row,
        rank:
          total === null || high === low
            ? null
            : total === high && total > 0n
              ? ('best' as const)
              : total === low && total < 0n
                ? ('worst' as const)
                : null,
        share: total === null || top === 0n ? null : Number((abs(total) * 1000n) / top) / 10,
      };
    })
    .sort((a, b) => {
      const x = value(a.total);
      const y = value(b.total);
      if (x === null || y === null) return x === null && y === null ? a.coin.localeCompare(b.coin) : x === null ? 1 : -1;
      return x === y ? a.coin.localeCompare(b.coin) : y > x ? 1 : -1;
    });
}

export function fundingTotal(payments: readonly { amount: Decimal; asset: string }[]): Part {
  if (payments.length === 0) return NONE;
  let sum = 0n;
  for (const payment of payments) {
    if (!/^(USDC|USDT|USD)(-PERP)?$/.test(payment.asset)) return UNKNOWN;
    const amount = dec(payment.amount);
    if (amount === null) return UNKNOWN;
    sum += amount;
  }
  return { kind: 'value', usd: str(sum) };
}
