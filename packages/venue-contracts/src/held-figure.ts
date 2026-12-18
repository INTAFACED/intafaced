export const FIGURE_STATES = ['known', 'stale', 'unknown'] as const;
export type FigureState = (typeof FIGURE_STATES)[number];

export const UNKNOWN_FIGURE_REASONS = ['not_reported', 'no_as_of', 'source_unavailable', 'as_of_ahead', 'malformed'] as const;
export type UnknownFigureReason = (typeof UNKNOWN_FIGURE_REASONS)[number];

export type HeldFigure =
  | {
      readonly state: 'known' | 'stale';
      readonly source: string;
      readonly amount: string;
      readonly asOf: Date;
      readonly staleAfterMs: number;
    }
  | {
      readonly state: 'unknown';
      readonly source: string;
      readonly amount: null;
      readonly asOf: Date | null;
      readonly staleAfterMs: number;
      readonly reason: UnknownFigureReason;
    };

export type HeldFigureWire =
  | {
      readonly state: 'known' | 'stale';
      readonly source: string;
      readonly amount: string;
      readonly asOf: string;
      readonly staleAfterMs: number;
      readonly reason: null;
    }
  | {
      readonly state: 'unknown';
      readonly source: string;
      readonly amount: null;
      readonly asOf: string | null;
      readonly staleAfterMs: number;
      readonly reason: UnknownFigureReason;
    };

const DECIMAL = /^-?\d+(\.\d{1,18})?$/;

export interface HeldFigureRead {
  readonly source: string;
  readonly amount: string | null;
  readonly asOf: Date | null;
  readonly staleAfterMs: number;
  readonly now: Date;
  readonly unavailable?: boolean;
}

export function heldFigure(read: HeldFigureRead): HeldFigure {
  const { source, amount, asOf, staleAfterMs, now } = read;
  if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs <= 0) {
    throw new TypeError(`${source} declares no staleness limit (staleAfterMs ${String(staleAfterMs)}): every source must declare one`);
  }
  if (asOf !== null && Number.isNaN(asOf.getTime())) {
    throw new TypeError(`${source} sent an as-of time that is not a time`);
  }
  const unknown = (reason: UnknownFigureReason): HeldFigure =>
    Object.freeze({ state: 'unknown', source, amount: null, asOf, staleAfterMs, reason });
  if (amount === null) return unknown(read.unavailable ? 'source_unavailable' : 'not_reported');
  if (!DECIMAL.test(amount)) return unknown('malformed');
  if (asOf === null) return unknown('no_as_of');
  const age = now.getTime() - asOf.getTime();
  if (age < -staleAfterMs) return unknown('as_of_ahead');
  return Object.freeze({ state: age > staleAfterMs ? 'stale' : 'known', source, amount, asOf, staleAfterMs });
}

export type ReportedFigure = Extract<HeldFigure, { readonly state: 'known' | 'stale' }>;
export type ReportedFigureWire = Extract<HeldFigureWire, { readonly state: 'known' | 'stale' }>;

export function heldFigureWire(figure: ReportedFigure): ReportedFigureWire;
export function heldFigureWire(figure: HeldFigure): HeldFigureWire;
export function heldFigureWire(figure: HeldFigure): HeldFigureWire {
  if (figure.state === 'unknown') {
    return {
      state: 'unknown',
      source: figure.source,
      amount: null,
      asOf: figure.asOf ? figure.asOf.toISOString() : null,
      staleAfterMs: figure.staleAfterMs,
      reason: figure.reason,
    };
  }
  return {
    state: figure.state,
    source: figure.source,
    amount: figure.amount,
    asOf: figure.asOf.toISOString(),
    staleAfterMs: figure.staleAfterMs,
    reason: null,
  };
}
