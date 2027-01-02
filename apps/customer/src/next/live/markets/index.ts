/** The market for everybody: what there is, what moved, what is usual, and what one asset did for this person. */
import type { Candle, Known, Live, Market, MarketId, Position, Quote, Time, Trade } from '../../plug';
import type { Asset, Back, Board, Facts, MarketsPart, Moved, Paths } from '../../plug/markets';
import { asKnown } from '../market';
import { all, derive, has, live, LOADING, perKey, type Answer, type Get, type Pace, type Store } from '../store';
import { farthestDays, type FarthestDays } from '../../base/worst-day';
import type { Untold } from '../trades-of';
import { assetsOf, find, withWords, type Words } from './assets';
import { boardOf, factsOf, pathsOf, type Kept } from './board';
import { didOf } from './did';
import { movedOf, type Prices } from './moved';
import { NO_PAST, pastOf, type Pasts } from './pasts';

type Quotes = Readonly<Record<MarketId, Quote>>;
export interface MarketReads {
  markets: Store<Known<readonly Market[]>>;
  quotes: Store<Known<Quotes>>;
  prices: Store<Prices>;
  days: Store<Answer<Pasts['days']>>;
  slices: Store<Answer<Pasts['slices']>>;
  /** One market's own days, by the exchange. Asked only where our service keeps none. */
  candles(market: MarketId): Store<Known<readonly Candle[]>>;
  /** One market's days of the past year, with their highest and lowest prices. */
  year(market: MarketId): Store<Answer<Parameters<typeof farthestDays>[0]>>;
  /** The account scope of the portfolio readings. */
  whose(get: Get): string;
  positions: Store<Known<readonly Position[]>>;
  trades: Store<Known<readonly Trade[]>>;
  untold: Store<Known<readonly Untold[]>>;
  sold: Store<Known<Readonly<Record<MarketId, string | null>>>>;
  /** Null until its file is here. Nobody asks for it by reading this. */
  words: Store<Words | null>;
  now(): Time;
}
export type MarketPart = Pick<MarketsPart, 'assets' | 'asset' | 'find' | 'moved'> &
  Required<Pick<MarketsPart, 'board' | 'paths' | 'facts' | 'did'>>;

const MINUTE = 60_000;
const MOST = 8;
const NOT_LISTED = { missing: 'unread', why: 'This market isn’t traded here. Type its name in the search line to see what is.' } as const;
const everywhere = () => '';

/** Worked out again when what it is about changes, and otherwise at most once in `everyMs`: rows must not jump under a finger. */
function paced<T>(everyMs: number, now: () => Time) {
  let made: { about: unknown; at: Time; value: T } | null = null;
  return (about: unknown, work: (before: T | null) => T, refresh = false): T => {
    if (!refresh && made && made.about === about && now() - made.at < everyMs) return made.value;
    made = { about, at: now(), value: work(made?.value ?? null) };
    return made.value;
  };
}

export function createMarkets(reads: MarketReads): MarketPart {
  const quoted = (get: Get) => asKnown(get(reads.quotes));
  // a screen never waits for the past: until it is here, or when nobody can read it, its figures are null
  const past = (get: Get): Pasts => {
    const [days, slices] = [get(reads.days), get(reads.slices)];
    return { days: has(days) ? days.value : NO_PAST.days, slices: has(slices) ? slices.value : NO_PAST.slices };
  };

  const grouped = paced<Asset[]>(MINUTE, reads.now);
  let pending: MarketId[] = [],
    fromOld = false;
  let said: { of: readonly Asset[]; words: Words; value: readonly Asset[] } | null = null;
  const assets: Live<readonly Asset[]> = live(everywhere, (get) => {
    const words = get(reads.words);
    const prices = get(reads.quotes);
    return all([asKnown(get(reads.markets)), asKnown(prices)], (markets, quotes) => {
      const list = grouped(
        markets,
        (before) => {
          const missing = new Set<MarketId>();
          const list = assetsOf(markets, quotes, new Map(before?.map((one) => [one.id, one.main])), missing);
          pending = [...missing];
          fromOld = prices.is === 'old';
          return list;
        },
        (fromOld && prices.is === 'known') || pending.some((id) => !!quotes[id]),
      );
      if (!words) return list;
      if (said?.of !== list || said.words !== words) said = { of: list, words, value: withWords(list, words) };
      return said.value;
    });
  });
  const everything = (get: Get) => asKnown(get(assets));

  const asset = perKey((id): Live<Asset> =>
    live(
      () => id,
      (get) => {
        const list = everything(get);
        if (!has(list)) return list;
        const one = list.value.find((x) => x.id === id) ?? list.value.find((x) => x.markets.includes(id));
        return one ? { ...list, value: one } : NOT_LISTED;
      },
    ),
  );

  const moved = perKey((group): Live<Moved> => {
    const ordered = paced<Moved>(MINUTE / 4, reads.now);
    return live(everywhere, (get) => {
      const prices = get(reads.prices);
      return all([everything(get), quoted(get)], (list, quotes) =>
        ordered(list, () => movedOf(list, quotes, prices, group ? (group as Market['group']) : undefined, reads.now())),
      );
    });
  });

  const boarded = paced<Board>(5_000, reads.now);
  let lastBoardKey: { list: unknown; days: unknown; slices: unknown; prices: unknown; markets: unknown; without: unknown } | null = null;
  let boardToken = 0;
  /**
   * Its lists, prices and past days come one after the other while the app opens, and for each of them four hundred markets were worked out again, in the
   * same second in which a person waits for their own figures. Now that is done at most twice a second, and at once when there was no board yet.
   */
  const boardPace: Pace = {
    everyMs: 500,
    but: derive((get) => {
      const days = get(reads.days);
      return `${has(everything(get)) && has(quoted(get))} ${has(days) || days.missing}`;
    }),
  };
  const board: Live<Board> = live(
    everywhere,
    (get) => {
      const [pasts, prices, markets] = [past(get), get(reads.prices), asKnown(get(reads.markets))];
      const days = get(reads.days);
      const without = has(days) ? undefined : days.missing === 'loading' ? 'reading' : 'unread';
      return all([everything(get), quoted(get)], (list, quotes) => {
        const mVal = has(markets) ? markets.value : null;
        if (
          !lastBoardKey ||
          lastBoardKey.list !== list ||
          lastBoardKey.days !== pasts.days ||
          lastBoardKey.slices !== pasts.slices ||
          lastBoardKey.prices !== prices ||
          lastBoardKey.markets !== mVal ||
          lastBoardKey.without !== without
        ) {
          lastBoardKey = { list, days: pasts.days, slices: pasts.slices, prices, markets: mVal, without };
          boardToken += 1;
        }
        return boarded(boardToken, () => {
          const by = new Map(mVal ? mVal.map((one) => [one.id, one]) : []);
          const made = boardOf(list, quotes, { market: (id) => by.get(id), pasts, now: reads.now(), prices });
          return without ? { ...made, without } : made;
        });
      });
    },
    boardPace,
  );

  const paths = perKey((back): Live<Paths> => {
    const kept: Kept = new Map();
    const timed = paced<Paths>(15_000, reads.now);
    let lastKey: { list: unknown; days: unknown; slices: unknown } | null = null;
    let token = 0;
    return live(everywhere, (get) => {
      const pasts = past(get);
      return all([everything(get), quoted(get)], (list, quotes) => {
        if (!lastKey || lastKey.list !== list || lastKey.days !== pasts.days || lastKey.slices !== pasts.slices) {
          lastKey = { list, days: pasts.days, slices: pasts.slices };
          token += 1;
        }
        return timed(token, () => pathsOf(list, quotes, back as Back, { pasts, now: reads.now(), kept }));
      });
    });
  });

  const facts = perKey((id): Live<Facts> => {
    const timed = paced<Facts>(60_000, reads.now);
    let lastKey: {
      one: unknown;
      list: unknown;
      days: unknown;
      slices: unknown;
      candles: unknown;
      year: unknown;
      prices: unknown;
    } | null = null;
    let token = 0;
    return live(
      () => id,
      (get) => {
        const [one, list, quotes, days] = [asKnown(get(asset(id))), everything(get), quoted(get), get(reads.days)];
        if (!has(one)) return one;
        const kept = has(days) && pastOf(days.value, one.value) !== null;
        if (!kept && !has(days) && days.missing === 'loading') return LOADING;
        const own: Answer<readonly Candle[]> = kept ? { value: [], at: days.at } : asKnown(get(reads.candles(one.value.main)));
        const year = get(reads.year(one.value.main));
        const yearRows = has(year) ? year.value : null;
        const prices = get(reads.prices);
        const pasts = past(get);
        return all([own, list, quotes], (candles, every, now) => {
          if (
            !lastKey ||
            lastKey.one !== one.value ||
            lastKey.list !== every ||
            lastKey.days !== pasts.days ||
            lastKey.slices !== pasts.slices ||
            lastKey.candles !== candles ||
            lastKey.year !== yearRows ||
            lastKey.prices !== prices
          ) {
            lastKey = { one: one.value, list: every, days: pasts.days, slices: pasts.slices, candles, year: yearRows, prices };
            token += 1;
          }
          return timed(token, () => {
            const at = reads.now();
            const far: FarthestDays | null = yearRows ? farthestDays(yearRows, at) : null;
            return factsOf(one.value, every, now, { pasts, now: at, candles, prices, far });
          });
        });
      },
    );
  });

  // Market data is shared. The result belongs to the current portfolio.
  const did = perKey((id) =>
    live(
      (get) => `${id} ${reads.whose(get)}`,
      (get) => {
        const one = asKnown(get(asset(id)));
        const mine = [
          asKnown(get(reads.positions)),
          asKnown(get(reads.trades)),
          asKnown(get(reads.untold)),
          asKnown(get(reads.sold)),
        ] as const;
        if (!has(one)) return one;
        return all(mine, (positions, trades, untold, sold) => didOf(one.value.markets, { positions, trades, untold, sold }));
      },
    ),
  );

  return {
    assets,
    asset,
    find(text, most = MOST) {
      const list = asKnown(assets.read());
      return has(list) ? find(list.value, text, most, reads.words.read()) : [];
    },
    moved: (group) => moved(group ?? ''),
    board,
    paths,
    facts,
    did,
  };
}
