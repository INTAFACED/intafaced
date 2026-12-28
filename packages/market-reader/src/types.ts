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
  /**
   * This coin was away, and now its price and its trades come again. `trades` are those of the time between, oldest first and often none: as many as the
   * exchange still gives. They are only to be shown: the prices of that moment are gone, so nothing may be filled or judged on them.
   */
  onMissedTrades?(coin: string, trades: readonly RealTrade[]): void;
  onPrices(prices: RealPrices): void;
  /**
   * From this moment these coins have no real price. Each is back when its next onBook and its next onPrices have both arrived, and one whose
   * book is not read (`followBooks`) with its next onPrices.
   */
  onAway(coins: readonly string[], why: string): void;
}

/**
 * Whose turn a read is. `first` is money and the list of markets, `person` is somebody who looks at it now, `past` is what happened on
 * the account somebody just copied, which they see arrive, `owed` is a full hour's funding, which is worked out exactly however late it is
 * read, so it takes a small share of each minute and nobody waits behind it, `replay` is a ten-minute public lookup on its own budget behind everything live,
 * and `later` is what nobody waits for.
 */
export type ReadTurn = 'first' | 'person' | 'past' | 'owed' | 'replay' | 'later';

export interface KeptChart {
  readonly coin: string;
  readonly interval: string;
  /** Every bar that opened from here on, and closed by `wholeToMs`, is in it. The one that was still open then may be, too. */
  readonly fromMs: number;
  readonly wholeToMs: number;
  /** Oldest first. */
  readonly rows: readonly RealCandle[];
}

/** Where candles outlive a restart. Without one they are held in memory only. */
export interface KeptCandles {
  load(coin: string): readonly KeptChart[];
  /** Each comes with the rows that are new. What it kept from before `fromMs` may go. */
  save(charts: readonly KeptChart[]): void;
}

export type MarketReaderErrorCode = 'refused' | 'busy' | 'down' | 'closed' | 'aborted';

export class MarketReaderError extends Error {
  constructor(
    readonly code: MarketReaderErrorCode,
    message: string,
    /** With `busy`: how long until it is worth asking again. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'MarketReaderError';
  }
}
