/** WHAT A CLOSED TRADE RISKED, and how far the price went while it was open. The plug's part for it: `plug.measured`, by `Trade.closingFillId`. */
import type { Dec } from '../plug';

export interface Measure {
  /** What it would have lost at the first stop it had, before fees. Null: it opened without a stop, or with one that could lose nothing. */
  readonly risk: Dec | null;
  /** How far the price went against it and in its favour, as a share of its average entry. Null: the exchange no longer lists every minute of it. */
  readonly against: Dec | null;
  readonly favour: Dec | null;
}
export type Measured = ReadonlyMap<string, Measure>;
