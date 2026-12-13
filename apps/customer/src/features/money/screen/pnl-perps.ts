import { add, dec, decOrNull, ratio, sumOf, times, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import type { PnlFigure } from './pnl-model';
export const PERP_WINDOW_DAYS = 30;

export interface PerpPosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly entryPrice: string;
  readonly markPrice: string;
  readonly unrealisedPnl: string;
  readonly leverageBps: number;
}

export interface PerpFill {
  readonly fillId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly venueFee: string;
  readonly builderFee: string;
  readonly feeAsset: string;
  readonly realisedPnl: string | null;
  readonly filledAt: string;
}

export interface PerpOpen {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Decimal;
  readonly entryPrice: Decimal;
  readonly markPrice: Decimal;
  readonly costUsd: Decimal | null;
  readonly worthUsd: Decimal | null;
  readonly unrealisedUsd: Decimal;
  readonly ratio: Decimal | null;
  readonly times: string;
}

export interface PerpClosed {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly at: string;
  readonly realisedUsd: Decimal;
}

export interface PerpBook {
  readonly open: readonly PerpOpen[];
  readonly closed: readonly PerpClosed[];
  readonly unrealisedUsd: Decimal | null;
  readonly realisedUsd: Decimal | null;
  readonly feesUsd: Decimal | null;
}

const DOLLAR = /^(USDC|USDT|USD)(-PERP)?$/;

const product = (a: string, b: string): Scaled | null => {
  const x = dec(a);
  const y = dec(b);
  return x === null || y === null ? null : times(x, y);
};
export function perpBook(positions: readonly PerpPosition[], fills: readonly PerpFill[], perps: ReadonlySet<string>): PerpBook {
  const open: PerpOpen[] = positions
    .filter((p) => (dec(p.size) ?? 0n) !== 0n)
    .map((p) => {
      const cost = product(p.size, p.entryPrice);
      const worth = product(p.size, p.markPrice);
      const unrealised = dec(p.unrealisedPnl) ?? 0n;
      const share = cost === null || cost === 0n ? null : ratio(unrealised, cost < 0n ? -cost : cost);
      return {
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        costUsd: decOrNull(cost),
        worthUsd: decOrNull(worth),
        unrealisedUsd: p.unrealisedPnl,
        ratio: decOrNull(share),
        times: String(Math.round(p.leverageBps / 100) / 100),
      };
    });
  const perpFills = fills.filter((f) => perps.has(f.symbol));
  const closed: PerpClosed[] = perpFills
    .filter((f) => f.realisedPnl !== null && (dec(f.realisedPnl) ?? 0n) !== 0n)
    .sort((a, b) => b.filledAt.localeCompare(a.filledAt) || a.fillId.localeCompare(b.fillId))
    .map((f) => ({
      id: f.fillId,
      symbol: f.symbol,
      side: f.side === 'sell' ? 'long' : 'short',
      at: f.filledAt,
      realisedUsd: f.realisedPnl!,
    }));
  const fees = perpFills.map((f) => (DOLLAR.test(f.feeAsset) ? add(dec(f.venueFee) ?? 0n, dec(f.builderFee) ?? 0n) : null));
  return {
    open,
    closed,
    unrealisedUsd: open.length === 0 ? null : decOrNull(sumOf(open.map((p) => dec(p.unrealisedUsd)!))),
    realisedUsd: closed.length === 0 ? null : decOrNull(sumOf(closed.map((c) => dec(c.realisedUsd)!))),
    feesUsd: fees.some((f) => f === null) ? null : decOrNull(sumOf(fees as Scaled[])),
  };
}
export function plusPerps(figure: PnlFigure, usd: Decimal | null): PnlFigure {
  if (usd === null) return figure;
  if (figure.kind === 'unknown') return figure;
  const base = figure.kind === 'value' ? (dec(figure.usd) ?? 0n) : 0n;
  return { kind: 'value', usd: decOrNull(add(base, dec(usd) ?? 0n)) ?? '0' };
}
export function plusKnown(a: Decimal | null, b: Decimal | null): Decimal | null {
  if (a === null || b === null) return null;
  return decOrNull(add(dec(a) ?? 0n, dec(b) ?? 0n));
}
