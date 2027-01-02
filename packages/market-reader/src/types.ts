/** Every price and size is a decimal string, and every time is epoch ms. */
export interface RealMarket {
  readonly coin: string;
  /** Null means the exchange's own list. */
  readonly dex: { readonly name: string; readonly fullName: string } | null;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly marginTiers: readonly { readonly from: string; readonly maxLeverage: number }[];
  /** What it charges beside the account's own rate, in the exchange's words. The exchange's own list names neither. */
  readonly deployerFeeScale: string | null;
  readonly growthMode: string | null;
}

export interface RealBook {
  readonly coin: string;
  readonly timeMs: number;
  readonly bids: readonly { px: string; sz: string }[];
  readonly asks: readonly { px: string; sz: string }[];
  /** It has exactly the time of the newest one before it, as the first book after a cut can: the same offers once more, and no new ones. */
  readonly again?: true;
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

/** Who writes down every trade is told each one, and for which markets that is surely all of them. */
export interface TradeListener {
  /** All trades of one message in the exchange's order. The first after `onHears` goes back to before it, so some may have been heard already. */
  onEach(coin: string, trades: readonly RealTrade[]): void;
  /** From then on every trade of this market comes. */
  onHears(coin: string, sinceMs: number): void;
  /** They come no longer. `silently`: they stopped some time after the last one that came, and only now it shows. */
  onLost(coin: string, silently: boolean): void;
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
 * `follow` is months of a trader's past for somebody who asks what following them would have left, a small share of each minute behind all of
 * those, `lines` is the half hours of every market that lists and scans are made of, which have to be there soon after each start, `ahead` is a
 * ten-minute lookup that nobody asked for yet, and `later` is everything else nobody waits for.
 */
export type ReadTurn = 'first' | 'person' | 'past' | 'owed' | 'replay' | 'follow' | 'lines' | 'ahead' | 'later';
/** A ten-minute lookup, whether somebody waits for it or not: it reads its own few hours, and leaves the charts people look at alone. */
export const isLookup = (turn: ReadTurn): boolean => turn === 'replay' || turn === 'ahead';

/** Nobody looks at it now: it keeps its place in the line, and doesn't count as a chart somebody opened. */
export const isUnseen = (turn: ReadTurn): boolean => turn === 'lines' || turn === 'later';

export interface KeptChart {
  readonly coin: string;
  readonly interval: string;
  /** Every bar that opened from here on, and closed by `wholeToMs`, is in it. Later ones may be, too, but can lack trades. */
  readonly fromMs: number;
  readonly wholeToMs: number;
  /** Oldest first. */
  readonly rows: readonly RealCandle[];
  /** It was kept before gaps were checked, so some of its bars may be half ones: it is read anew once. */
  readonly doubted?: boolean;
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
