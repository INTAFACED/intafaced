/** THEIR CHECKLIST BESIDE EACH TRADE: what was ticked when its order went out. The plug's part for it: `plug.checks`. */
import type { Live, MarketId, Time } from '../plug';

/** By `tradeKey`: whether every line was ticked at the order that opened this closed trade. A trade without a list isn't in it. */
export type Checked = ReadonlyMap<string, boolean>;
export interface TicksSent {
  /** This press. Kept once, however often it is told. */
  readonly id: string;
  readonly market: MarketId;
  readonly ticked: readonly string[];
  readonly open: readonly string[];
  /** When it was pressed, by this device. */
  readonly at: Time;
}
export interface TradeChecks {
  read: Live<Checked>;
  /** Told after the exchange took the order. It never holds the order up, and one that can't be kept is left out of the results. */
  keep(sent: TicksSent): void;
}
