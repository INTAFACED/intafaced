import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import { heldFigure, heldFigureWire, type HeldFigure, type HeldFigureWire } from './held-figure.js';
import type { AsOf, UserVenueBalance, UserVenueDescriptor, UserVenuePosition } from './user-venue.js';

export function venueFigure(
  venue: Pick<UserVenueDescriptor, 'displayName' | 'figureStaleAfterMs'>,
  amount: Amount,
  read: Pick<AsOf<unknown>, 'reportedAt'>,
  now: Date,
): HeldFigure {
  return heldFigure({
    source: venue.displayName,
    amount: formatAmount(amount),
    asOf: read.reportedAt ?? null,
    staleAfterMs: venue.figureStaleAfterMs ?? Number.NaN,
    now,
  });
}

export interface VenueBalanceFigures {
  readonly asset: string;
  readonly free: HeldFigureWire;
  readonly locked: HeldFigureWire;
  readonly total: HeldFigureWire;
}

export interface VenuePositionFigures {
  readonly symbol: string;
  readonly side: UserVenuePosition['side'];
  readonly size: HeldFigureWire;
  readonly entryPrice: HeldFigureWire;
  readonly markPrice: HeldFigureWire;
  readonly unrealisedPnl: HeldFigureWire;
  readonly margin: HeldFigureWire;
}

type Venue = Pick<UserVenueDescriptor, 'displayName' | 'figureStaleAfterMs'>;

export function venueBalanceFigures(venue: Venue, read: AsOf<readonly UserVenueBalance[]>, now: Date): VenueBalanceFigures[] {
  const f = (amount: Amount) => heldFigureWire(venueFigure(venue, amount, read, now));
  return read.value.map((b) => ({ asset: b.asset, free: f(b.free), locked: f(b.locked), total: f(b.total) }));
}

export function venuePositionFigures(venue: Venue, read: AsOf<readonly UserVenuePosition[]>, now: Date): VenuePositionFigures[] {
  const f = (amount: Amount) => heldFigureWire(venueFigure(venue, amount, read, now));
  return read.value.map((p) => ({
    symbol: p.symbol,
    side: p.side,
    size: f(p.size),
    entryPrice: f(p.entryPrice),
    markPrice: f(p.markPrice),
    unrealisedPnl: f(p.unrealisedPnl),
    margin: f(p.margin),
  }));
}
