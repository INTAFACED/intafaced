/** One public account, live and only read, as "Can I walk away?" wants to see it. */
import type { PublicAccount, PublicAway, PublicFill, PublicPrice } from '@intafaced/account-reader';
import type { Came, Reading, Source } from '../night';
import { endedBy, remember, type Stood } from '../night/ended';
import type { Ended } from '../night/ring';
import { div, type Look, type MarketId, type Price, type Time } from '../night/sums';
import type { Exchange } from './exchange';

/** So long the first look waits for everything, before it says what is missing. */
const PATIENCE = 15_000;
/** After a trade the money and a new market are read. So long it only says that it reads again, and then what is still missing. */
const AGAIN_FOR = 5_000;
/** So long the first look waits for the worst day of a trade without a stop once all else is here, or its stop would change under somebody's eyes. */
const DAYS_FOR = 5_000;
const MOST_FILLS = 600;

const priceFrom = ({ mark, oracle, funding, dayBefore }: PublicPrice): Price => ({
  mark,
  index: oracle,
  funding,
  change: dayBefore === null ? null : div(mark - dayBefore, dayBefore),
});
const openIn = ({ places }: PublicAccount): MarketId[] => places.flatMap(({ positions }) => positions.map(({ coin }) => coin));

/** `days: true` also reads each coin's worst day this year. Whoever reads those by themselves leaves it out, so nothing is asked twice. */
export function follow(exchange: Exchange, address: string, { days = false } = {}): Source & { close(): void } {
  const { reader, clock } = exchange;
  const began = clock();
  const ears = new Set<(came?: Came) => void>();
  const prices = new Map<MarketId, { price: Price; at: Time }>();
  const listening = new Map<MarketId, () => void>();
  const stood: Stood = new Map();
  let fills = new Map<string, PublicFill>();
  let ended: Ended[] = [];
  let account: PublicAccount | null = null;
  /** Why that one isn't current any more. */
  let away: PublicAway | null = null;
  /** Whether one ever had everything, and since when the newest one hasn't. */
  let whole = false;
  /** Since when only the worst days are missing. */
  let daysSince: Time | null = null;
  let partSince: Time | null = null;

  const tell = (came?: Came): void => {
    for (const ear of ears) ear(came);
  };
  const take = (price: PublicPrice): void => {
    prices.set(price.coin, { price: priceFrom(price), at: price.atMs });
  };
  /** Listens to the prices of what is open, and to no others. */
  function hear(open: readonly MarketId[]): void {
    for (const [id, off] of listening) {
      if (open.includes(id)) continue;
      off();
      listening.delete(id);
      // When it is opened again, the old price would look like the one now.
      prices.delete(id);
    }
    for (const id of open) {
      if (listening.has(id)) continue;
      const off = reader.followPrice(id, (price) => {
        take(price);
        tell({ market: id, mark: price.mark });
      });
      listening.set(id, off);
    }
  }

  const offs = [
    exchange.onNews(tell),
    reader.follow(address, {
      onAccount(next) {
        account = next;
        away = null;
        remember(stood, next.orders);
        hear(openIn(next));
        tell();
      },
      onAway(why) {
        away = why;
        partSince = null;
        tell();
      },
      onFills(more) {
        const all = [...new Map([...fills, ...more.map((fill): [string, PublicFill] => [fill.id, fill])]).values()];
        fills = new Map(
          all
            .sort((a, b) => a.atMs - b.atMs)
            .slice(-MOST_FILLS)
            .map((fill) => [fill.id, fill]),
        );
        ended = endedBy([...fills.values()], stood);
        tell();
      },
    }),
  ];

  const bookOf = (id: MarketId) => exchange.book(id, prices.get(id)?.price.mark ?? null);
  /** Asks for whatever it misses. */
  function isWhole(it: PublicAccount): boolean {
    let all = Object.values(it.terms).every((term) => term !== null);
    for (const id of openIn(it)) {
      const first = exchange.firstPrice(id);
      if (!prices.has(id) && first !== null) take(first);
      const here = [exchange.knows(id), prices.has(id), bookOf(id) !== null];
      if (here.includes(false)) all = false;
    }
    return all;
  }

  const worstDay = (id: MarketId) => exchange.worstDay(id, prices.get(id)?.price.change ?? null);
  const isBare = (it: PublicAccount, id: MarketId) => !it.orders.some(({ coin, kind }) => coin === id && kind === 'stop');

  return {
    worstDay,
    read() {
      if (away === 'unreadable') return 'unreadable';
      const now = clock();
      if (account === null) return now - began < PATIENCE ? 'reading' : 'no answer';
      const all = away === null && isWhole(account);
      if (days && all && !whole) {
        daysSince ??= now;
        const bare = openIn(account).filter((id) => isBare(account!, id));
        if (bare.map(worstDay).includes(null) && now - daysSince < DAYS_FOR) return 'reading';
      }
      if (all) whole = true;
      if (!whole && now - began < PATIENCE) return 'reading';
      if (away !== null) return away === 'changed' ? 'reading again' : away;
      partSince = all ? null : (partSince ?? now);
      if (whole && partSince !== null && now - partSince < AGAIN_FOR) return 'reading again';
      const look: Look = {
        now,
        market: (id) => exchange.rules(id),
        live: (id) => prices.get(id)?.price ?? null,
        mark: (id) => prices.get(id)?.price.mark ?? null,
      };
      return {
        account,
        look,
        pricedAt: (id) => prices.get(id)?.at ?? null,
        book: bookOf,
      } satisfies Reading;
    },
    pending: () => account,
    ended: () => ended,
    hours: (id) => exchange.hours(id),
    between: (id, from, to) => exchange.between(id, from, to),
    onNews(ear) {
      ears.add(ear);
      return () => {
        ears.delete(ear);
      };
    },
    close() {
      for (const off of [...offs, ...listening.values()]) off();
      listening.clear();
      ears.clear();
    },
  };
}
