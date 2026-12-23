/** Every price and size is a decimal string, and every time is epoch ms. */
export interface RealMarket {
  readonly coin: string;
  /** Null means the exchange's own list. */
  readonly dex: { readonly name: string; readonly fullName: string } | null;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly marginTiers: readonly { readonly from: string; readonly maxLeverage: number }[];
}

export interface RealBook {
  readonly coin: string;
  readonly timeMs: number;
  readonly bids: readonly { px: string; sz: string }[];
  readonly asks: readonly { px: string; sz: string }[];
}

/** Three of the ways the exchange joins a book: fewer leading figures in a price are wider steps, and the same levels reach further. */
export type BookFigures = 2 | 3 | 4;

export interface RealTrade {
  readonly id: string;
  readonly px: string;
  readonly sz: string;
  readonly takerSide: 'buy' | 'sell';
  readonly timeMs: number;
}

export interface RealPrices {
  readonly coin: string;
  readonly mark: string;
  readonly oracle: string;
  readonly dayOpen: string | null;
  readonly funding: string | null;
  readonly openInterest: string | null;
  readonly dayBaseVolume: string | null;
  readonly dayVolume: string | null;
}

export interface RealCandle {
  readonly openMs: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

export interface RealFunding {
  readonly timeMs: number;
  readonly rate: string;
  readonly premium: string | null;
}

export interface MarketReaderEvents {
  onBook(book: RealBook): void;
  /** New trades only, oldest first. */
  onTrades(coin: string, trades: readonly RealTrade[]): void;
  onPrices(prices: RealPrices): void;
  /** From this moment these coins have no real price. Each is back when its next onBook and its next onPrices have both arrived. */
  onAway(coins: readonly string[], why: string): void;
}

export type MarketReaderErrorCode = 'refused' | 'busy' | 'down' | 'closed';

export class MarketReaderError extends Error {
  constructor(
    readonly code: MarketReaderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MarketReaderError';
  }
}
