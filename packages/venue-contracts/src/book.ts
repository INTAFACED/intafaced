import type { Amount } from '@intafaced/ledger-client/money';
import type { PriceLevel } from './decimal.js';

export interface SequenceStamp {
  readonly firstSequence: number;
  readonly lastSequence: number;
}

export interface VenueBookSnapshot {
  readonly venueId: string;
  readonly symbol: string;
  readonly bids: readonly PriceLevel[];
  readonly asks: readonly PriceLevel[];
  readonly sequence: number;
  readonly sequenced: boolean;
  readonly observedAt: Date;
}

export interface VenueBookDelta {
  readonly venueId: string;
  readonly symbol: string;
  readonly sequence: SequenceStamp;
  readonly bids: readonly (readonly [price: string, quantity: string])[];
  readonly asks: readonly (readonly [price: string, quantity: string])[];
  readonly observedAt: Date;
}

export type BookSyncState =
  | 'awaiting-snapshot'
  | 'live'
  | 'desynced';

export interface BookTop {
  readonly bestBid: Amount | null;
  readonly bestAsk: Amount | null;
  readonly bestBidQty: Amount | null;
  readonly bestAskQty: Amount | null;
  readonly spread: Amount | null;
  readonly mid: Amount | null;
}

export function topOfBook(bids: readonly PriceLevel[], asks: readonly PriceLevel[]): BookTop {
  const bid = bids[0] ?? null;
  const ask = asks[0] ?? null;
  const bestBid = bid?.[0] ?? null;
  const bestAsk = ask?.[0] ?? null;

  return {
    bestBid,
    bestAsk,
    bestBidQty: bid?.[1] ?? null,
    bestAskQty: ask?.[1] ?? null,
    spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
    mid: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2n : null,
  };
}

export function midFromSnapshot(snapshot: VenueBookSnapshot | null | undefined): Amount | null {
  if (!snapshot) return null;
  return topOfBook(snapshot.bids, snapshot.asks).mid;
}

export function isCrossed(top: BookTop): boolean {
  return top.bestBid !== null && top.bestAsk !== null && top.bestBid >= top.bestAsk;
}
