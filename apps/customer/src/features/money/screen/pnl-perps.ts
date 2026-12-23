import { add, dec, decOrNull, ratio, sumOf, times, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import { addFigures, type PnlFigure, type PnlFigures } from './pnl-model';
import type { Part } from './pnl-desk-model';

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
  /** A position is open, or perpetuals were traded in the window. */
  readonly any: boolean;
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
      const worth = product(p.size, p.markPrice);
      const unrealised = dec(p.unrealisedPnl) ?? 0n;
      // External: Hyperliquid rounds the entry price it reports, and takes the worth and the result from the exact one. So size
      // times that price is up to 0.39 USDC off in packages/venue-hyperliquid/recordings, and the exact cost follows from those two.
      const cost = worth === null ? null : p.side === 'long' ? worth - unrealised : worth + unrealised;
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
    any: open.length > 0 || perpFills.length > 0,
    feesUsd: fees.some((f) => f === null) ? null : decOrNull(sumOf(fees as Scaled[])),
  };
}

export type PerpState = 'read' | 'reading' | 'unread' | 'absent';

const NO_FIGURE: PnlFigure = { kind: 'none', reason: 'no_trades' };
const PERPS_LEFT_OUT: PnlFigure = { kind: 'unknown', reason: 'perps_left_out', missing: [{ part: 'perps' }] };
const PERPS_UNREAD: PnlFigure = { kind: 'unknown', reason: 'perps_unread', missing: [{ part: 'perps' }] };
const PERPS_READING: PnlFigure = { kind: 'unknown', reason: 'perps_reading', missing: [{ part: 'perps' }] };

export function perpFigures(state: PerpState, book: PerpBook | null, funding: Part | 'reading') {
  const same = (f: PnlFigure) => ({ unrealised: f, closed: f, realised: f, fees: f, result: f });
  if (state === 'unread') return same(PERPS_UNREAD);
  if (state === 'reading') return same(PERPS_READING);
  if (book === null || !book.any) return same(NO_FIGURE);
  const figure = (usd: Decimal | null): PnlFigure => (usd === null ? NO_FIGURE : { kind: 'value', usd });
  const unrealised = figure(book.unrealisedUsd);
  const closed = figure(book.realisedUsd);
  const fees: PnlFigure =
    book.feesUsd === null ? { kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'fees' }] } : figure(book.feesUsd);
  const feesPaid = fees.kind === 'value' ? (dec(fees.usd) ?? 0n) : null;
  const paid: PnlFigure = feesPaid === null ? fees : feesPaid === 0n ? NO_FIGURE : figure(decOrNull(-feesPaid));
  const funded: PnlFigure =
    funding === 'reading' || funding.kind === 'unknown'
      ? { kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'funding' }] }
      : funding.kind === 'none'
        ? NO_FIGURE
        : { kind: 'value', usd: funding.usd };
  // External: Hyperliquid's fills give `closedPnl` as price move times size and `fee` apart (every close in
  // packages/venue-hyperliquid/recordings), and `unrealizedPnl` holds no funding, so fees and funding are
  // counted here, inside realised: all time is realised plus unrealised (J-portfolio-05 #1 and #3).
  const realised = [paid, funded].reduce(addFigures, closed);
  return { unrealised, closed, realised, fees, result: addFigures(realised, unrealised) };
}

/** The coins' figures with the perpetuals in them. The last trade and the 24 hours cover coins only, and say so. */
export function withPerps(spot: PnlFigures, perps: ReturnType<typeof perpFigures>): PnlFigures {
  const coinsOnly = (figure: PnlFigure) => (perps.result.kind === 'none' ? figure : addFigures(figure, PERPS_LEFT_OUT));
  return {
    all: addFigures(spot.all, perps.result),
    realised: addFigures(spot.realised, perps.realised),
    unrealised: addFigures(spot.unrealised, perps.unrealised),
    last: { ...spot.last, figure: coinsOnly(spot.last.figure) },
    day: coinsOnly(spot.day),
  };
}
