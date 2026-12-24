import type { Dec, Live, MarketId, Side, Time } from '../../plug.ts';

export type CopyFrom = { readonly address: string } | { readonly book: string };

export interface FoundTrade {
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
  readonly entry: Dec;
  readonly leverage: Dec;
  readonly isolated: boolean;
  readonly margin: Dec;
  readonly value: Dec;
  readonly result: Dec;
  readonly liquidation: Dec | null;
}

export interface FoundOrder {
  readonly id: string;
  readonly market: MarketId;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly trigger: Dec | null;
  readonly price: Dec | null;
  readonly size: Dec;
  readonly closesOnly: boolean;
  readonly placed: Time;
  readonly behind: string | null;
}

export interface FoundCoin {
  readonly coin: string;
  readonly size: Dec;
  readonly worth: Dec;
}

export interface NotTheSame {
  readonly what: 'trade' | 'order' | 'coin';
  readonly name: string;
  readonly worth: Dec | null;
  readonly words: string;
}

export interface Found {
  readonly address: string | null;
  readonly at: Time;
  readonly restless: string | null;
  readonly there: Dec;
  readonly here: Dec;
  readonly elsewhere: Dec | null;
  readonly dollars: Dec;
  readonly trades: readonly FoundTrade[];
  readonly orders: readonly FoundOrder[];
  readonly coins: readonly FoundCoin[];
  readonly left: readonly NotTheSame[];
  readonly leftInAll: number;
  readonly turned: readonly NotTheSame[];
  readonly line: string | null;
}

export type CopyNow =
  | { readonly at: 'none' }
  | { readonly at: 'reading'; readonly ahead: number }
  | { readonly at: 'failed'; readonly why: CopyFailed; readonly words: string }
  | { readonly at: 'read'; readonly found: Found; readonly asks: string | null; readonly refused: string | null }
  | { readonly at: 'copied'; readonly made: Copied; readonly found: Found | null };

export type CopyFailed =
  'not an address' | 'nothing there' | 'nothing to copy' | 'trading key' | 'no answer' | 'unreadable' | 'too many people' | 'not sent';

export type Copied = Omit<Found, 'dollars' | 'trades' | 'orders' | 'coins'> & {
  readonly copied: Time;
  readonly trades: number;
  readonly orders: number;
  readonly coins: number;
  readonly touched: boolean;
};

export interface Book {
  readonly id: string;
  readonly words: string;
  readonly worth: Dec;
  readonly trades: number;
  readonly markets: readonly MarketId[];
  readonly noStop: number;
}

export interface Holds {
  readonly market: MarketId;
  readonly side: Side;
  readonly size: { readonly in: 'coins' | 'position' | 'margin'; readonly amount: Dec };
  readonly leverage: Dec;
  readonly entry: Dec;
  readonly stop?: Dec;
  readonly target?: Dec;
}

export interface CopyPart {
  readonly now: Live<CopyNow>;
  read(from: CopyFrom): void;
  copy(): void;
  clear(): void;
  readonly books?: Live<readonly Book[]>;
  add?(holds: Holds): Promise<string | null>;
}
