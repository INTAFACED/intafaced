/** The market for everybody: what there is, what moved, what is usual, and what one asset did for this person. */
import type { Candle, Known, Live, Market, MarketId, Position, Quote, Time, Trade } from '../../plug';
import type { Asset, Back, Board, Did, Facts, MarketsPart, Moved, Paths } from '../../plug/markets';
import { asKnown } from '../market';
import { all, derive, has, live, LOADING, perKey, type Answer, type Get, type Store } from '../store';
import type { Untold } from '../trades-of';
import { assetsOf, find } from './assets';
import { boardOf, factsOf, pathsOf, type Kept } from './board';
import { didOf } from './did';
import { counted, movedOf, type Prices } from './moved';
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
  positions: Store<Known<readonly Position[]>>;
  trades: Store<Known<readonly Trade[]>>;
  untold: Store<Known<readonly Untold[]>>;
  sold: Store<Known<Readonly<Record<MarketId, string | null>>>>;
  now(): Time;
}
export type MarketPart = Pick<MarketsPart, 'assets' | 'asset' | 'find' | 'moved'> &
  Required<Pick<MarketsPart, 'board' | 'paths' | 'facts' | 'did'>>;

const MINUTE = 60_000;
const MOST = 8;
const NOT_LISTED = { missing: 'unread', why: 'This market isn’t traded here. Type its name in the search line to see what is.' } as const;
const everywhere = () => '';

const unreadOf = (parts: readonly Answer<unknown>[]): { missing: 'unread'; why: string } | null => {
  for (const part of parts) if (!has(part) && part.missing === 'unread') return part;
  return null;
};

function sameKeys(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  let n = 0;
  for (const k in a) {
    if (!Object.hasOwn(b, k)) return false;
    n += 1;
  }
  let m = 0;
  for (const _ in b) m += 1;
  return n === m;
}

/** Worked out again when what it is about changes, and otherwise at most once in `everyMs`: rows must not jump under a finger. */
function paced<T>(everyMs: number, now: () => Time) {
  let made: { about: unknown; at: Time; value: T } | null = null;
  return (about: unknown, work: (before: T | null) => T): T => {
    if (made && made.about === about && now() - made.at < everyMs) return made.value;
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
  const assets: Live<readonly Asset[]> = live(everywhere, (get) =>
    all([asKnown(get(reads.markets)), quoted(get)], (markets, quotes) =>
      grouped(markets, (before) => assetsOf(markets, quotes, new Map(before?.map((one) => [one.id, one.main])))),
    ),
  );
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
        ordered(list, () => movedOf(list, quotes, prices, group ? (group as Market['group']) : undefined)),
      );
    });
  });

  const boarded = paced<Board>(5_000, reads.now);
  let lastBoardKey: { list: unknown; days: unknown; slices: unknown; prices: unknown; markets: unknown } | null = null;
  let boardToken = 0;
  const board: Live<Board> = live(everywhere, (get) => {
    const [pasts, prices, markets] = [past(get), get(reads.prices), asKnown(get(reads.markets))];
    return all([everything(get), quoted(get)], (list, quotes) => {
      const mVal = has(markets) ? markets.value : null;
      if (
        !lastBoardKey ||
        lastBoardKey.list !== list ||
        lastBoardKey.days !== pasts.days ||
        lastBoardKey.slices !== pasts.slices ||
        lastBoardKey.prices !== prices ||
        lastBoardKey.markets !== mVal
      ) {
        lastBoardKey = { list, days: pasts.days, slices: pasts.slices, prices, markets: mVal };
        boardToken += 1;
      }
      return boarded(boardToken, () => {
        const by = new Map(mVal ? mVal.map((one) => [one.id, one]) : []);
        return boardOf(list, quotes, { market: (id) => by.get(id), pasts, now: reads.now(), prices });
      });
    });
  });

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

  // Which markets pass `counted()` volume/index checks, paced to 5s and keeping the same object ref when the set is unchanged,
  // so `facts(id)` never subscribes directly to raw 60Hz `reads.quotes`.
  const countedPaced = paced<Answer<Quotes>>(5_000, reads.now);
  let lastCountedKey: { list: unknown; prices: Prices; late: boolean } | null = null;
  let countedToken = 0;
  const countedQuotes = derive((get): Answer<Quotes> => {
    const prices = get(reads.prices);
    const [list, quotes] = [everything(get), quoted(get)];
    if (!has(list) || !has(quotes)) return unreadOf([list, quotes]) ?? LOADING;
    const late = list.late === true || quotes.late === true;
    const at = Math.min(list.at, quotes.at);
    if (!lastCountedKey || lastCountedKey.list !== list.value || lastCountedKey.prices !== prices || lastCountedKey.late !== late) {
      lastCountedKey = { list: list.value, prices, late };
      countedToken += 1;
    }
    return countedPaced(countedToken, (before) => {
      const next: Record<MarketId, Quote> = {};
      for (const a of list.value) {
        const q = quotes.value[a.main];
        if (q && counted(q, prices)) next[a.main] = q;
      }
      if (before && has(before) && (before.late === true) === late && sameKeys(before.value, next)) return before;
      return { value: next, at, ...(late ? { late } : {}) };
    });
  });

  const facts = perKey((id): Live<Facts> => {
    const timed = paced<Answer<Facts>>(5_000, reads.now);
    let lastKey: {
      one: unknown;
      every: unknown;
      now: unknown;
      days: unknown;
      candles: unknown;
      prices: Prices;
      late: boolean;
    } | null = null;
    let token = 0;
    return live(
      () => id,
      (get) => {
        const [one, list, quotes, days, prices] = [
          asKnown(get(asset(id))),
          everything(get),
          get(countedQuotes),
          get(reads.days),
          get(reads.prices),
        ];
        if (!has(one)) return one;
        const kept = has(days) && pastOf(days.value, one.value) !== null;
        if (!kept && !has(days) && days.missing === 'loading') return LOADING;
        const own: Answer<readonly Candle[]> = kept ? { value: [], at: days.at } : asKnown(get(reads.candles(one.value.main)));
        if (!has(own) || !has(list) || !has(quotes)) return unreadOf([own, list, quotes]) ?? LOADING;
        const daysVal = has(days) ? days.value : NO_PAST.days;
        const late = own.late === true || list.late === true || quotes.late === true;
        const at = Math.min(own.at, list.at, quotes.at);
        if (
          !lastKey ||
          lastKey.one !== one.value ||
          lastKey.every !== list.value ||
          lastKey.now !== quotes.value ||
          lastKey.days !== daysVal ||
          lastKey.candles !== own.value ||
          lastKey.prices !== prices ||
          lastKey.late !== late
        ) {
          lastKey = { one: one.value, every: list.value, now: quotes.value, days: daysVal, candles: own.value, prices, late };
          token += 1;
        }
        return timed(token, () => ({
          value: factsOf(one.value, list.value, quotes.value, {
            pasts: { days: daysVal, slices: NO_PAST.slices },
            now: reads.now(),
            candles: own.value,
            prices,
          }),
          at,
          ...(late ? { late } : {}),
        }));
      },
    );
  });

  const did = perKey((id): Live<Did | null> => {
    const timed = paced<Answer<Did | null>>(2_000, reads.now);
    let lastKey: {
      one: unknown;
      trades: unknown;
      untold: unknown;
      sold: unknown;
      posStruct: string;
      late: boolean;
    } | null = null;
    let lastFlat: Answer<Did | null> | null = null;
    let token = 0;
    return live(
      () => id,
      (get) => {
        const one = asKnown(get(asset(id)));
        const [positions, trades, untold, sold] = [
          asKnown(get(reads.positions)),
          asKnown(get(reads.trades)),
          asKnown(get(reads.untold)),
          asKnown(get(reads.sold)),
        ] as const;
        if (!has(one)) return one;
        if (!has(positions) || !has(trades) || !has(untold) || !has(sold)) return unreadOf([positions, trades, untold, sold]) ?? LOADING;
        const mineMarkets = one.value.markets;
        const posStruct = positions.value
          .filter((p) => mineMarkets.includes(p.market))
          .map((p) => `${p.market}:${p.side ?? ''}:${p.size ?? ''}:${p.paid === null ? 'null' : (p.paid?.funding ?? '')}`)
          .join('|');
        const late = positions.late === true || trades.late === true || untold.late === true || sold.late === true;
        const at = Math.min(positions.at, trades.at, untold.at, sold.at);
        const sameStruct =
          lastKey !== null &&
          lastKey.one === one.value &&
          lastKey.trades === trades.value &&
          lastKey.untold === untold.value &&
          lastKey.sold === sold.value &&
          lastKey.posStruct === posStruct &&
          lastKey.late === late;
        // No open position in this asset: unrelated position ticks cannot affect its result at all.
        if (sameStruct && posStruct === '' && lastFlat !== null) return lastFlat;
        if (!sameStruct) {
          lastKey = { one: one.value, trades: trades.value, untold: untold.value, sold: sold.value, posStruct, late };
          token += 1;
        }
        const ans = timed(token, () => ({
          value: didOf(mineMarkets, { positions: positions.value, trades: trades.value, untold: untold.value, sold: sold.value }),
          at,
          ...(late ? { late } : {}),
        }));
        lastFlat = posStruct === '' ? ans : null;
        return ans;
      },
    );
  });

  return {
    assets,
    asset,
    find(text, most = MOST) {
      const list = asKnown(assets.read());
      return has(list) ? find(list.value, text, most) : [];
    },
    moved: (group) => moved(group ?? ''),
    board,
    paths,
    facts,
    did,
  };
}
