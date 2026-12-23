import { followAccount } from './account.js';
import { bookOf, candlesOf, kindsOf, listsOf, marketsOf, priceOf, type MarketsAnswer } from './answers.js';
import { CANDLES_PER_ANSWER, CANDLE_MS, addressOf, type CandleLength } from './door.js';
import { Line, type LineOptions } from './line.js';
import {
  AccountReaderError,
  type PublicAccountEvents,
  type PublicBook,
  type PublicCandle,
  type PublicMarketKind,
  type PublicPrice,
} from './types.js';

export type AccountReaderOptions = LineOptions;

export interface CandlesWanted {
  readonly coin: string;
  readonly length: CandleLength;
  readonly fromMs: number;
  readonly toMs: number;
  readonly later?: boolean;
}

const read = <T>(take: () => T): T => {
  try {
    return take();
  } catch (error) {
    throw new AccountReaderError('unreadable', error instanceof Error ? error.message : String(error));
  }
};

/** Reads any public account at the real exchange, from the visitor's own browser. It can't sign, order or change anything: `door.ts` holds all it may ask. */
export class AccountReader {
  private readonly line: Line;
  private readonly clock: () => number;

  constructor(options: AccountReaderOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.line = new Line(options);
  }

  /** The address as the exchange writes it, or null. */
  static address(typed: string): string | null {
    try {
      return addressOf(typed);
    } catch {
      return null;
    }
  }

  follow(address: string, events: PublicAccountEvents): () => void {
    return followAccount({ line: this.line, clock: this.clock }, address, events);
  }

  /** The price of one market, now and with every change. */
  followPrice(coin: string, onPrice: (price: PublicPrice) => void): () => void {
    return this.line.hear({ of: 'price', coin }, (data) => {
      let price: PublicPrice;
      try {
        price = priceOf(data, this.clock());
      } catch {
        return; // An unreadable price is no price. What stood there grows old, and whoever shows it can see that.
      }
      onPrice(price);
    });
  }

  onUp(ear: (up: boolean) => void): () => void {
    return this.line.onUp(ear);
  }

  get isUp(): boolean {
    return this.line.isUp;
  }

  /** Every market list: the exchange's own comes first and has no name. */
  async lists(): Promise<string[]> {
    const answer = await this.line.ask({ of: 'lists' });
    return read(() => listsOf(answer));
  }

  /** What the markets that others run are about: a stock, an index, oil. */
  async kinds(): Promise<ReadonlyMap<string, PublicMarketKind>> {
    const answer = await this.line.ask({ of: 'kinds' });
    return read(() => kindsOf(answer));
  }

  async markets(list: string): Promise<MarketsAnswer> {
    const answer = await this.line.ask({ of: 'markets', list });
    return read(() => marketsOf(answer, this.clock()));
  }

  async book(coin: string): Promise<PublicBook> {
    const answer = await this.line.ask({ of: 'book', coin });
    return read(() => bookOf(answer));
  }

  /** Oldest first. `later`: what somebody waits for goes first. */
  async candles({ coin, length, fromMs, toMs, later = false }: CandlesWanted): Promise<PublicCandle[]> {
    if (toMs - fromMs > CANDLES_PER_ANSWER * CANDLE_MS[length])
      throw new AccountReaderError('refused', 'more candles than one answer holds');
    const answer = await this.line.ask({ of: 'candles', coin, length, fromMs, toMs }, later);
    return read(() => candlesOf(answer));
  }

  close(): void {
    this.line.close();
  }
}
