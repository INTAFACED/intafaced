/** WHY A TRADE WAS TAKEN: the person's own words on it, and the name they give that kind of trade. The plug's part for it: `plug.notes`. */
import type { Live, MarketId, Refused, Time } from '../plug';

export interface TradeNote {
  /** Its own name at our service: `tradeKey` or `planKey` of `base/trade-notes.ts`. */
  readonly trade: string;
  readonly market: MarketId;
  /** What they call this kind of trade: "Breakout". Null: they gave it no name. */
  readonly setup: string | null;
  readonly words: string;
  /** Which writing of it this is. Whoever changes it says which one they saw. */
  readonly at: string;
}
/** All notes of the account that stands here, each beside its trade. */
export interface Noted {
  /** The person and the account these are of. What was typed under another one is never written here. */
  readonly whose: string;
  /** By `tradeKey`. */
  readonly of: ReadonlyMap<string, TradeNote>;
  /** Written before there was a trade: it goes with the next one in that market. By market. */
  readonly planned: ReadonlyMap<MarketId, TradeNote>;
  /** Every name they gave a setup, the one used last first. */
  readonly setups: readonly string[];
}
export interface Notes {
  read: Live<Noted>;
  /**
   * Writes it whole. No setup and no words take it away. `was`: the note that stood there while they wrote. Where another one stands by then, from their
   * phone perhaps, nothing is written: that is `CHANGED`, and `read` has the other one.
   */
  write(
    note: Pick<TradeNote, 'trade' | 'market' | 'setup' | 'words'>,
    was: TradeNote | null,
    /** `Noted.whose` as it was when they began to write. */ whose: string,
  ): Promise<{ readonly ok: true } | Refused>;
}
export const CHANGED = 'next.note_changed';
export type Opened = { readonly market: MarketId; readonly openedAt: Time };
