import type { FreezeReader } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { Chain } from './chain/chain.js';
import type { OrderBook } from './cow/order-book.js';
import type { Fee } from './cow/order.js';
import type { Practice } from './practice.js';
import type { Sql } from './store/db.js';

/** Our contract for repeated orders, as it says itself. */
export interface RepeatOrder {
  readonly address: Address;
  readonly maxOpenFor: number;
  readonly maxToleranceBps: number;
}

export interface Settings {
  readonly fee: Fee & { readonly label: string };
  /** Null where our contract does not exist: then repeated orders are refused and the rest works. */
  readonly repeat: RepeatOrder | null;
  /** Whether our contract for stops stands there. */
  readonly stops: boolean;
  /** That contract, and earlier ones whose orders may still run. */
  readonly repeatOrders: readonly RepeatOrder[];
  /** An order this far below the Chainlink value is refused. The owner's to set. */
  readonly maxOffMarketBps: number;
  /** Blocks, the trade's own included, before we show a fill. Nobody is paid because of it. */
  readonly confirmations: number;
  readonly retrySeconds: number;
  /** A block that may hold something of ours and shows nothing is asked again after so long. */
  readonly logsAgainMs: number;
  readonly relay: boolean;
  /** The app gives up on an answer after 15 seconds. Before that it gets what we know without the network. */
  readonly answersWithinMs: number;
}

export interface Log {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface App {
  readonly sql: Sql;
  readonly chain: Chain;
  readonly book: OrderBook;
  /** Whether a person froze their account. Asked through `domain/freeze.ts` alone. */
  readonly freeze: FreezeReader;
  readonly settings: Settings;
  /** Null: a public test network. */
  readonly practice: Practice | null;
  readonly log: Log;
}
