/**
 * `plug.reading`: what somebody's own account says, from the same lists and the same sums as every other screen. What stands open is looked at again
 * at every price and waits for nothing else. The past is worked out once for each new list, in small pieces so that the page never waits for it.
 */
import { dec, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { adds, coverOf, type HurtAccount } from '../../../features/trade/risk/hurt';
import { aged } from '../../base/held';
import { resting, withWaits, type Coin } from '../../base/if-moved';
import type { Holding, Known, Live, MarketId, Plug, Position, Time, Trade } from '../../plug';
import type { CopiedPast, CopyNow } from '../../plug/copy';
import type { Reading } from '../../plug/reading';
import * as account from '../account';
import { whatIf } from '../act';
import { quotes } from '../market';
import { daysOf, everyDay } from '../markets/pasts';
import { holdings, owned } from '../money';
import type { Row } from '../money/activity';
import { everyEnded } from '../money/rooms';
import { answer } from '../money/then';
import { stands } from '../moves/coin-stops';
import { stopsOf } from '../moves/owned';
import { stillOf, wholeAt } from '../orders/so-far';
import { tradesCoins } from '../orders/words';
import { listing } from '../services';
import { derive, has, kept, live, LOADING, map, type Answer, type Get, type Store } from '../store';
import * as recent from '../trades';
import type { Ended, Untold } from '../trades-of';
import { bestOf, ordered, plain } from './choose';
import { factsOf } from './facts';
import { BOOKED_KINDS, ENOUGH, KINDS, LATER_KINDS, type Booked, type Found, type Past } from './habits';
import { foundLately, lastTrade, type Weeks } from './lately';
import { foundOpen, type Open, type Said } from './open';
import * as say from './words';

/**
 * What trades and funding came to, the same lines and the same sums as Activity shows. A coin that was bought or sold is no trade: Activity tells it
 * apart, and what it made isn't always known. Null: what one of them cost isn't known in dollars.
 */
export function bookedOf(rows: readonly Row[]): Booked | null {
  const isCoin = (one: Row) => one.group !== 'money' && one.market !== null && tradesCoins(one.market);
  const own = rows.filter((one) => one.group !== 'money' && !isCoin(one));
  if (!own.length || own.some((one) => one.uncounted !== null)) return null;
  const by = new Map<MarketId, Scaled>();
  for (const one of own) if (one.market !== null) by.set(one.market, sumOf([by.get(one.market) ?? ZERO, one.closed, one.paid, one.cost]));
  return {
    closed: sumOf(own.map((one) => one.closed)),
    funding: sumOf(own.map((one) => one.paid)),
    fees: -sumOf(own.map((one) => one.cost)),
    moving: -sumOf(rows.filter((one) => one.group === 'money').map((one) => one.cost)),
    by,
    coins: rows.some(isCoin),
  };
}

// ---------------------------------------------------------------- the past, in small pieces

interface From {
  readonly whose: string;
  readonly ended: readonly Ended[];
  readonly untold: readonly Untold[];
  readonly rows: readonly Row[];
  /** A list didn't answer that isn't about trades, and a fee can stand in it. */
  readonly silent: boolean;
  /** From here on nothing is missing: no fill and no funding. Null: it holds from the first trade on. */
  readonly start: Time | null;
  /** Trades that aren't among these, so none of these is "the best one" and none "the most". */
  readonly left: boolean;
}
interface Made {
  readonly from: From;
  readonly weeks: Weeks;
  readonly habits: readonly Found[];
}
/** As long as one piece may hold the page: a frame at sixty a second is 16. */
const PIECE_MS = 8;
const pause = () => new Promise<void>((go) => setTimeout(go));
export const firstFill = (rows: readonly Row[]): number | null => {
  const first = rows.reduce((least, one) => (one.group === 'trades' ? Math.min(least, one.at) : least), Infinity);
  return first === Infinity ? null : first;
};
/** Null: nothing more is needed of it, because somebody else is here or a newer list came. */
export async function workedOut(from: From, stop: () => boolean): Promise<Made | null> {
  const { start } = from;
  const since = <T>(all: readonly T[], at: (one: T) => Time) => (start === null ? all : all.filter((one) => at(one) >= start));
  const past: Past = { facts: factsOf(from.ended), booked: bookedOf(since(from.rows, (one) => one.at)), since: start };
  const found: Found[] = [];
  let begun = performance.now();
  // "your largest losses" isn't true of a list in which every tenth trade is missing
  const whole = since(from.untold, (one) => one.at).length * 10 <= from.ended.length;
  if (past.facts.length > 0)
    for (const kind of !whole ? BOOKED_KINDS : start !== null || from.left ? LATER_KINDS : KINDS) {
      if (performance.now() - begun > PIECE_MS) {
        await pause();
        begun = performance.now();
      }
      if (stop()) return null;
      const one = kind(past);
      if (one) found.push(one);
    }
  const weeks: Weeks = {
    facts: past.facts,
    untold: from.untold,
    rows: from.rows,
    silent: from.silent,
    from: from.left ? Infinity : (start ?? 0),
  };
  return { from, weeks, habits: ordered(found, past) };
}
/** Beside everything else. What was made last stays until the new one is there, and only for the same person. */
export function inPieces(from: Store<Answer<From>>): Store<Answer<Made>> {
  let made: Made | null = null;
  let going: From | null = null;
  const watchers = new Set<() => void>();
  const result: Store<Made | null> = {
    read: () => made,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
  };
  async function work(now: From) {
    going = now;
    await pause();
    const done = await workedOut(now, () => going !== now);
    if (!done || going !== now) return;
    going = null;
    made = done;
    for (const watcher of watchers) watcher();
  }
  return derive((get): Answer<Made> => {
    const now = get(from);
    if (!has(now)) return now;
    const last = get(result);
    const same = last?.from.whose === now.value.whose;
    if (same && last.from === now.value) return { ...now, value: last };
    if (going !== now.value) void work(now.value);
    return same ? { ...now, value: last } : LOADING;
  });
}
/** What was traded before the account was copied from a public one. `loading`: nobody knows yet whether it is a copy. Null: nothing came along. */
export type Before = CopiedPast | 'loading' | null;
export function beforeOf(now: Known<CopyNow> | null): Before {
  if (now === null || now.is === 'unknown') return null;
  if (now.is === 'loading') return 'loading';
  return now.value.at === 'none' ? null : (now.value.made?.past ?? null);
}
const here = (before: Before): CopiedPast | null => (before !== null && before !== 'loading' && before.state === 'here' ? before : null);

interface Listed extends Pick<From, 'whose' | 'ended' | 'untold' | 'rows' | 'silent'> {
  /** The exchange lists no older fill than those that were read, though there were some. */
  readonly cut: boolean;
  readonly came: CopiedPast | null;
}
/** A trade that was opened before everything is known came to something else than it says: it counts as one that nobody can tell. */
function fromStart<T extends { readonly trade: Trade }>(ended: readonly T[], untold: readonly Untold[], start: Time) {
  const early = ended.filter(({ trade }) => trade.openedAt < start).map(({ trade }) => ({ market: trade.market, at: trade.closedAt }));
  return { ended: ended.filter(({ trade }) => trade.openedAt >= start), untold: [...untold, ...early] };
}
/** What is known whole. The trades from before a copy may reach back less far than the account does, and their funding less far than they do. */
export const fromOf = kept(({ cut, came, ...lists }: Listed): From => {
  const first = firstFill(lists.rows);
  const paid = came?.funding ?? null;
  const known = [cut ? first : null, came?.from ?? null, first !== null && paid !== null && paid > first ? paid : null].filter(
    (one) => one !== null,
  );
  const whole = known.length ? Math.max(...known) : null;
  // it begins with a fill, so that every sentence names the same day as "1,940 fills since 13 May"
  const start = whole === null ? null : (firstFill(lists.rows.filter((one) => one.at >= whole)) ?? whole);
  return { ...lists, ...(whole === null ? {} : fromStart(lists.ended, lists.untold, whole)), start, left: (came?.left ?? 0) > 0 };
});

// ---------------------------------------------------------------- what stands open

const openingIn = ({ orders, positions, markets }: HurtAccount): Open['opening'] =>
  [...new Set((orders ?? []).filter((one) => adds(one, positions)).map((one) => one.symbol))].flatMap((market) => {
    const mark = positions.some((one) => one.symbol === market) ? null : markets?.find((one) => one.symbol === market)?.mark;
    return mark?.known ? [{ market, mark: mark.value }] : [];
  });
const weakIn = (risk: HurtAccount, market: MarketId, fills: Parameters<typeof coverOf>[2]): ReturnType<Open['weak']> => {
  const position = risk.positions.find((one) => one.symbol === market);
  if (!position) return null;
  const { kind, not } = coverOf(position, risk, fills);
  return kind !== 'whole' && (not?.worth === 'late' || not?.worth === 'limit') ? { why: not.worth, price: not.price } : null;
};
const movesIn = (days: Answer<Readonly<Record<MarketId, Parameters<typeof daysOf>[0]>>>, market: MarketId) =>
  has(days) && days.value[market] ? daysOf(days.value[market]).moves : null;
/** The coins with the stops and the orders that wait on them, as the search counts them. */
function lyingIn(get: Get, coins: readonly Holding[]): Coin[] {
  const listed = get(listing).data?.value ?? [];
  const [orders, stops, now] = [answer(get(account.orders)), stopsOf(get), answer(get(quotes))];
  return withWaits(
    coins,
    resting(has(orders) ? orders.value : []),
    (has(stops) ? stops.value : []).filter(stands).map((one) => ({ market: one.symbol, price: one.triggerPrice!, size: one.quantity })),
    (market) => listed.find((one) => one.symbol === market && one.kind === 'spot' && one.quoteAsset === 'USDC')?.baseAsset ?? null,
    (market) => (has(now) ? (now.value[market]?.mark ?? null) : null),
  );
}
const open = derive((get): Answer<Open & { readonly settling: boolean }> => {
  const orders = account.openOrders(get);
  // whether a trade has a stop comes first of all, so nothing is said before the orders have answered, or didn't
  if (!has(orders) && orders.missing === 'loading') return LOADING;
  const [risk, sums] = [get(account.risked), get(account.soFars)];
  const [coins, all, days] = [answer(get(holdings)), answer(get(owned)), get(everyDay)];
  const fills = account.orNull(account.readFills(get));
  const positions = get(account.positions);
  return map(answer(positions), (trades) => ({
    trades: positions.is === 'old' ? trades.map(aged) : trades,
    coins: has(coins) ? coins.value : null,
    ...(has(coins) && has(all) ? { lying: lyingIn(get, all.value) } : {}),
    opening: has(risk) ? openingIn(risk.value) : [],
    settling: !has(coins) && coins.missing === 'loading',
    whatIf: (prices) => whatIf(prices),
    weak: (market) => (has(risk) ? weakIn(risk.value, market, fills) : null),
    atEntry(market) {
      const position = has(risk) ? risk.value.positions.find((one) => one.symbol === market) : undefined;
      const sum = position && 'value' in sums ? stillOf(sums.value.get(market), position) : null;
      const bps = account.leaveBps(get, market);
      return position && sum && bps !== null ? wholeAt(position, sum, position.entryPrice, bps) : null;
    },
    moves: (market) => movesIn(days, market),
  }));
});

/**
 * What stands first on these trades. An account that was read and the copy of it are the same trades, so the sentence somebody is reading stays
 * while the one becomes the other. Another trade, or another size, is something new to say.
 */
let first: { readonly of: string; readonly said: Said } | null = null;
const tradesIn = (trades: readonly Position[]): string =>
  JSON.stringify(trades.map(({ market, side, size }) => [market, side, String(dec(size))]).sort());
const saidOf = (trades: readonly Position[]): Said | null => (first?.of === tradesIn(trades) ? first.said : null);
const saying = (trades: readonly Position[], top: Said | null | undefined): void => {
  if (top && trades.length > 0) first = { of: tradesIn(trades), said: { id: top.id, market: top.market } };
};

/** An account that was only read, as it stood then: a public one, before it is copied. */
export interface ReadAccount {
  readonly at: Time;
  readonly borrowed?: boolean;
  readonly trades: readonly Position[];
  readonly coins: readonly Holding[];
  /** The same positions with their orders, which `whatIf` is made from as well. */
  readonly account: HurtAccount;
  readonly whatIf: Plug['whatIf'];
}
/** The same sentences about it, from the same sums: `first` is the one to open with. Its past isn't known until the copy brings it. */
export const readingOf = ({ at, borrowed = false, trades, coins, account: read, whatIf: would }: ReadAccount): Live<Reading> =>
  live(
    () => '',
    (get) => {
      const [days, opening] = [get(everyDay), openingIn(read)];
      const adding = (read.orders ?? []).filter(
        (one) => adds(one, read.positions) && !read.positions.some((held) => held.symbol === one.symbol),
      );
      // an order that would open a trade where no price is known leaves out what becomes of everything
      const whole = adding.every((one) => opening.some(({ market }) => market === one.symbol));
      const all = foundOpen(
        {
          borrowed,
          trades,
          coins,
          opening,
          whatIf: would,
          weak: (market) => (trades.find((one) => one.market === market)?.guardsRead === 'known' ? weakIn(read, market, null) : null),
          atEntry: () => null,
          moves: (market) => movesIn(days, market),
        },
        saidOf(trades),
      ).filter((one) => whole || one.id !== 'if everything moves');
      saying(trades, all[0]);
      const past = { state: 'unread' as const, fills: 0, trades: 0, since: null, words: say.WITH_COPY };
      return { at, value: { first: all[0] ?? null, all, best: all.slice(0, 5), past } };
    },
  );

/** `start`: what a trade came to that was opened before it isn't known. */
const lastOf = kept((all: { trades: readonly Trade[]; untold: readonly Untold[]; start: Time; day: string }) => {
  const known = fromStart(
    all.trades.map((trade) => ({ trade })),
    all.untold,
    all.start,
  );
  return lastTrade(
    known.ended.map((one) => one.trade),
    known.untold,
    Date.now(),
  );
});
const later = kept(({ made, day: _day }: { made: Made; day: string }) => {
  const { ended, untold } = made.from;
  const trades = ended.map((one) => one.trade);
  return { last: lastTrade(trades, untold, Date.now()), weeks: foundLately(made.weeks, Date.now()) };
});
/** How far the past was read. What was traded before a copy may come behind it, so until then the account isn't "without a trade". */
export function pastOf(now: Answer<Made>, before: Before): Reading['past'] {
  const none = { fills: 0, trades: 0, since: null };
  if (before === 'loading' || before?.state === 'coming' || before?.older) return { state: 'reading', ...none, words: '' };
  if (!has(now)) return now.missing === 'loading' ? { state: 'reading', ...none, words: '' } : { state: 'unread', ...none, words: now.why };
  const { rows } = now.value.from;
  const { length: trades } = now.value.weeks.facts;
  const [fills, since] = [rows.filter((one) => one.group === 'trades').length, firstFill(rows)];
  // it came along, and the lists that hold it are being read again: the last days come first, and the rest a moment later
  if (before !== null && fills < before.trades) return { state: 'reading', ...none, words: '' };
  const reach = say.pastWords({ fills, since });
  if (before?.state === 'missing' && trades < ENOUGH) return { state: 'unread', fills, trades, since, words: before.words };
  if (before?.funding && since !== null && before.funding > since && trades < ENOUGH)
    return { state: 'unread', fills, trades, since, words: say.fundingWords(before.funding) };
  return { state: trades < ENOUGH ? 'few' : 'read', fills, trades, since, words: trades < ENOUGH ? say.fewWords(trades, ENOUGH) : reach };
}
/** `copy`: what stands here as a copy of a public account. Undefined where nothing can be copied. */
export function createReading(copy: () => Live<CopyNow> | undefined): Live<Reading> {
  const before = derive((get): Before => {
    const now = copy();
    return beforeOf(now ? get(now) : null);
  });
  const past = inPieces(
    derive((get): Answer<From> => {
      const whose = account.whose(get);
      const came = here(get(before));
      return map(answer(get(everyEnded)), (lists) => fromOf({ whose, ...lists, came }));
    }),
  );
  return live(account.whose, (get) => {
    const made = get(past);
    const [reach, came] = [pastOf(made, get(before)), here(get(before))];
    const start = Math.max(came?.from ?? 0, came?.funding ?? 0);
    const [ended, untold] = [answer(get(recent.trades)), answer(get(recent.untold))];
    const day = new Date().toDateString();
    return map(get(open), (now) => {
      const whole = has(made) ? later({ made: made.value, day }) : null;
      // with nothing open: from the last days at once, and from the whole list where it ended or began before them
      const soon = has(ended) && has(untold) ? lastOf({ trades: ended.value, untold: untold.value, start, day }) : null;
      const last = now.trades.length === 0 ? (soon ?? whole?.last) : null;
      const parts = {
        open: foundOpen(now, saidOf(now.trades)),
        lately: [...(last ? [last] : []), ...(whole?.weeks ?? [])],
        habits: has(made) ? made.value.habits : [],
      };
      const top = (now.trades.length === 0 ? parts.lately : parts.open)[0] ?? null;
      // whether a short stands on a coin of theirs decides what is said about it
      const waits = now.settling && !top?.urgent && now.trades.some((one) => one.side === 'short');
      // while the stops aren't freshly read, what comes first is said without them and isn't what stays
      if (!waits && now.trades.every((one) => one.guardsRead === 'known')) saying(now.trades, top);
      return {
        first: waits ? null : top,
        all: [...parts.open, ...parts.lately, ...parts.habits.map(plain)],
        best: bestOf(parts, reach.state === 'reading'),
        past: reach,
      };
    });
  });
}
