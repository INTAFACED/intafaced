/** What the page reads from the exchange once, for every account somebody looks at: markets, order books and past prices. */
import {
  AccountReader,
  type AccountReaderOptions,
  type PublicBook,
  type PublicCandle,
  type PublicMarketKind,
} from '@intafaced/account-reader';
import { NEEDS } from '../night/nights';
import { DAY, HOUR, abs, type Amount, type MarketId, type Rules, type Time } from '../night/sums';
import { Kept, KeptBy } from './kept';

const MINUTE = 60_000;
const BOOK_GOOD = 5 * MINUTE;
/** A book older than this says nothing about the market of now. */
const BOOK_MOST = 11 * MINUTE;
/** Orders move along with the price. Once it is a hundredth away from where it stood, the book is read again, this often at the most. */
const BOOK_MOVED = 100n;
const BOOK_AGAIN = MINUTE / 2;
/**
 * External: one internet address may spend 1,200 points a minute, and the past of one market costs 33. The reader waits for its turn and asks
 * again after a refusal. So many wait there at once, and the account somebody looks at now never stands behind all of another one.
 */
const PAST_AT_ONCE = 4;
/** More minutes than this don't come in one answer. */
const MINUTES_IN_ONE = 3 * DAY;

/** The exchange's own markets have no list in their name. */
export const listOf = (id: MarketId): string => (id.includes(':') ? id.slice(0, id.indexOf(':')) : '');

interface Listed {
  rules: ReadonlyMap<MarketId, Omit<Rules, 'kind'>>;
  prices: Awaited<ReturnType<AccountReader['markets']>>['prices'];
}

export class Exchange {
  readonly reader: AccountReader;
  readonly clock: () => Time;
  private readonly ears = new Set<() => void>();
  private readonly lists: KeptBy<Listed>;
  private readonly kinds: Kept<ReadonlyMap<string, PublicMarketKind>>;
  private readonly books: KeptBy<{ book: PublicBook; at: Time }>;
  /** The price when each book was first seen. */
  private readonly bookedAt = new WeakMap<PublicBook, Amount>();
  private readonly past: KeptBy<readonly PublicCandle[]>;
  /** The same market stays the same object, because the sums keep what they worked out for it. */
  private readonly made = new Map<MarketId, Rules>();

  constructor(options: AccountReaderOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.reader = new AccountReader(options);
    const how = { clock: this.clock, onNews: () => this.tell() };
    this.lists = new KeptBy(async (list) => {
      const { markets, prices, money } = await this.reader.markets(list);
      return { rules: new Map(markets.map((market) => [market.coin, { ...market, money }])), prices };
    }, how);
    this.kinds = new Kept(() => this.reader.kinds(), how);
    this.books = new KeptBy(async (coin) => ({ book: await this.reader.book(coin), at: this.clock() }), how);
    this.past = new KeptBy(
      async (coin) => {
        const toMs = this.clock();
        return this.reader.candles({ coin, length: '1h', fromMs: toMs - NEEDS * HOUR, toMs, later: true });
      },
      how,
      PAST_AT_ONCE,
    );
  }

  onNews(ear: () => void): () => void {
    this.ears.add(ear);
    return () => {
      this.ears.delete(ear);
    };
  }
  private tell(): void {
    for (const ear of this.ears) ear();
  }

  /** Null: not read yet, or it isn't listed. */
  rules(id: MarketId): Rules | null {
    const list = listOf(id);
    const market = this.lists.get(list, DAY)?.rules.get(id);
    if (market === undefined) return null;
    const kind = list === '' ? null : (this.kinds.get(DAY)?.get(id) ?? null);
    const was = this.made.get(id);
    if (was !== undefined && was.steps === market.steps && was.kind === kind) return was;
    const rules = { ...market, kind };
    this.made.set(id, rules);
    return rules;
  }
  /** Whether everything about the markets of this list is here. */
  knows(id: MarketId): boolean {
    const list = listOf(id);
    return this.lists.get(list, DAY) !== null && (list === '' || this.kinds.get(DAY) !== null);
  }
  /** The prices that came with the list, until the live ones are there. */
  firstPrice(id: MarketId): Listed['prices'][number] | null {
    return this.lists.get(listOf(id), DAY)?.prices.find(({ coin }) => coin === id) ?? null;
  }

  /** With the price now, so that a book which the market has left behind is read again sooner. */
  book(id: MarketId, mark: Amount | null): PublicBook | null {
    const kept = this.books.get(id, BOOK_GOOD);
    if (kept === null || this.clock() - kept.at >= BOOK_MOST) return null;
    if (mark !== null) {
      const stood = this.bookedAt.get(kept.book) ?? mark;
      this.bookedAt.set(kept.book, stood);
      if (abs(mark - stood) * BOOK_MOVED > stood) this.books.get(id, BOOK_AGAIN);
    }
    return kept.book;
  }
  /** Null: still on its way. A refusal is no answer, and it is asked again. */
  hours(id: MarketId): readonly PublicCandle[] | null {
    return this.past.get(id, 3 * HOUR);
  }
  async between(id: MarketId, from: Time, to: Time): Promise<{ low: Amount; high: Amount } | null> {
    const [length, step] = to - from < MINUTES_IN_ONE ? (['1m', MINUTE] as const) : (['1h', HOUR] as const);
    const all = await this.reader.candles({ coin: id, length, fromMs: from - (from % step), toMs: to });
    const [first] = all;
    if (first === undefined) return null;
    return all.reduce((so, { low, high }) => ({ low: low < so.low ? low : so.low, high: high > so.high ? high : so.high }), {
      low: first.low,
      high: first.high,
    });
  }
}
