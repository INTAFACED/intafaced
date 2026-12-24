/**
 * A trade that somebody shared, read from the exchange's own record: the link only says which trade it is. Taking it makes an
 * ordinary draft with its size, stop and target, and that draft goes through the one review like every other.
 */
import type { Dec, Draft, Live, MarketId, Refused, Side, Time } from '../plug.ts';

/** One of the person's own trades: an open position, or a closed one by the moment it closed. */
export interface OwnTrade {
  market: MarketId;
  side: Side;
  openedAt: Time | null;
  closedAt: Time | null;
}
export interface SharedTrade {
  market: MarketId;
  side: Side;
  /** False: the link itself says this trade and names nobody, so nothing here is checked against anybody's record, also not that it still runs. */
  onRecord: boolean;
  /** Null: the link doesn't say. */
  openedAt: Time | null;
  closedAt: Time | null;
  /** What is held now, or all of it once it is closed. Null: the link doesn't say, and nobody may guess it. */
  size: Dec | null;
  entry: Dec;
  exit: Dec | null;
  /** What a closed one made of what it cost: "0.05" is 5 %. After its fees when `afterFees`; funding isn't in it. */
  result: Dec | null;
  afterFees: boolean;
  /** What they did after sharing it, while it was open. */
  since: { added: Dec | null; closed: Dec | null; at: Time } | null;
  /** `part`: it covers only that much of what they hold. Null: the exchange shows none. */
  stop: { price: Dec; part: { covers: Dec; of: Dec } | null; late: boolean } | null;
  target: Dec | null;
  /** They left after sharing it. */
  gotOut: boolean;
  taking: Taking;
}
/**
 * Whether it can be taken now. `worst`: past this price it is another trade, so the order never goes there. `needsStop`: theirs has none
 * that the exchange shows, so the reader sets one; until then `worst` can be null. `own`: it is the reader's own trade, so nothing they
 * could still allow or connect lets them take it.
 */
export type Taking = { is: 'open'; worst: Dec | null; needsStop: boolean } | { is: 'no'; words: string; own?: true };
/** `risk`: the most it may lose at the stop, fees included. `stop`: only when `needsStop`. */
export interface TakeHow {
  risk: Dec;
  /** What is set at the exchange when absent. */
  leverage?: Dec;
  stop?: Dec;
}

export interface Shared {
  /** The link this page was opened with, until `forget`. */
  came: Live<string | null>;
  forget(): void;
  /** A link to one of the own trades. On an exchange with public accounts whoever has it can look up the whole account; on practice money it shows only this trade. Null: the exchange's record doesn't hold its opening. */
  link(of: OwnTrade): Live<string | null>;
  /**
   * A link that holds only these five and names nobody: no amount, no account. It opens on Home, on the Mac and on the phone. Null: one of them can't
   * go into a link.
   */
  plain(of: { market: MarketId; side: Side; entry: Dec; stop: Dec | null; target: Dec | null }): string | null;
  /** The trade behind a link, read again while somebody watches. `unknown` says why there is none to show. */
  trade(link: string): Live<SharedTrade>;
  /** The draft it would be, from what is known this moment. Cheap: for `preview` on every key press. */
  draft(link: string, how: TakeHow): Draft | Refused;
  /** The same after reading their trade, the price and the own positions again. For `review`; refused when anything changed meanwhile. */
  take(link: string, how: TakeHow): Promise<Draft | Refused>;
}
