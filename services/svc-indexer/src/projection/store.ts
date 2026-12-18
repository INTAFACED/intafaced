import type { Amount } from '@intafaced/ledger-client/money';
import type { BlockHash, ChainBlock, TakerSide } from '../chain/source.js';

export function finalizedHeightOf(head: { readonly height: number } | null, finalityDepth: number): number | null {
  return head ? Math.max(0, head.height - finalityDepth) : null;
}

export type BlockStatus = 'canonical' | 'orphaned';

export interface StoredBlock {
  readonly chainId: number;
  readonly height: number;
  readonly hash: BlockHash;
  readonly parentHash: BlockHash;
  readonly status: BlockStatus;
  readonly blockTime: Date;
  readonly eventCount: number;
}

export interface BookLevel {
  readonly price: Amount;
  readonly quantity: Amount;
}

export interface BookView {
  readonly market: string;
  readonly chainId: number;
  readonly asOfHeight: number | null;
  readonly asOfHash: BlockHash | null;
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
}

export interface FillRecord {
  readonly blockHeight: number;
  readonly blockHash: BlockHash;
  readonly logIndex: number;
  readonly market: string;
  readonly price: Amount;
  readonly quantity: Amount;
  readonly takerSide: TakerSide;
  readonly maker: string;
  readonly taker: string;
  readonly blockTime: Date;
}

export interface PositionRecord {
  readonly market: string;
  readonly account: string;
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly blockHeight: number;
  readonly blockHash: BlockHash;
}

export interface ApplyOutcome {
  readonly duplicate: boolean;
  readonly eventsApplied: number;
}

export interface UnwindOutcome {
  readonly blocksOrphaned: number;
  readonly bookLevelsRemoved: number;
  readonly fillsRemoved: number;
  readonly positionsRemoved: number;
}

export interface ProjectionStore {
  readonly chainId: number;

  head(): Promise<StoredBlock | null>;

  blockAt(height: number): Promise<StoredBlock | null>;

  earliestHeight(): Promise<number | null>;

  applyBlock(block: ChainBlock): Promise<ApplyOutcome>;

  unwindTo(height: number): Promise<UnwindOutcome>;

  prune(throughHeight: number): Promise<number>;

  book(market: string, depth: number, atHeight?: number): Promise<BookView>;

  bookFinalized(market: string, depth: number, finalityDepth: number): Promise<BookView>;
  recentFills(market: string, limit: number): Promise<readonly FillRecord[]>;
  fillsForAccount(account: string, limit: number): Promise<readonly FillRecord[]>;
  position(market: string, account: string): Promise<PositionRecord | null>;
  positionsOf(account: string, limit: number): Promise<readonly PositionRecord[]>;

  markets(limit: number): Promise<readonly string[]>;
}
