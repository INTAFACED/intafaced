/** `plug.money`: everything the money rooms read. What sends money is built apart and handed in, so that nothing here can move any. */
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenuePublicFees } from '@intafaced/contracts/trade-venue-door';
import { add, dec, str, sub, times, ZERO } from '../../../data/decimal';
import { begins } from '../../base/begins.ts';
import { someRead } from '../../base/known';
import { isBehind } from '../../base/still-loading.ts';
import type { VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import type { Dec, Live, MarketId, Range, Refused, Time, Trade } from '../../plug';
import type { Paid } from '../../plug/rest';
import type {
  Activity,
  ActivityAsk,
  Drawn,
  Fees,
  Money,
  MoneyPreview,
  Move,
  Rate,
  Referral,
  Somebody,
  TaxAs,
  Way,
  Year,
} from '../../plug/money';
import { clockTime, dayDate } from '../../../shared/time';
import * as account from '../account';
import { later } from '../later';
import { feesIn } from '../rest/fees';
import { ourWayOut, type SoFar } from '../orders/so-far';
import { oursOn } from '../our-fee';
import { handsIn, isHandedIn, isHandedInHome } from '../moves/sending/hands-in';
import { ownFee } from '../moves/sending/own-fee';
import { soonOf } from '../moves/sending/pace';
import { ownRate } from '../moves/coin-figures';
import { costOf, keeperOf, stays } from '../moves/sending/ways';
import { asKnown } from '../market';
import { publicFees } from '../market';
import { answered, api, firstStep, owner, read, venueSays, venueStatus } from '../services';
import { all, derive, has, kept, lazyLive, live, LOADING, map, perKey, perKeyLately, perObject, type Answer, type Get } from '../store';
import { walked, type Ended, type Unshared, type Untold } from '../trades-of';
import {
  activityOf,
  bookedOf,
  coinsSold,
  daysOf,
  owingFor,
  resultsBaseOf,
  resultsFromBase,
  rowsOf,
  uncounted,
  withPending,
  yearsOf,
  type Row,
} from './activity';
import { COPY_UNREAD, copyStands } from './copied';
import { unexplained } from './coins';
import { becauseOf, flying, gaps, holdings, landed, mayLeave, places } from './index';
import { feeCoinFrom, listed, passing, type Listed } from './lists';
import { recalled } from './recalled';
import { isFlying, movesOf, peopleOf } from './moves';
import type { Moved } from './moved';
import { call, names } from './named';
import { neverThere } from './never-there';
import { cameIn, isDollar, type Moment } from './past';
import { depositRoute, intoSpending, spending, staysHome, wallet, summary as paydaySummary } from './reads';
import { isHere, settled } from './settled';
import { answer, beganBy, holdsOn, paidInTime, pastFor } from './then';
import { elsewhere, missing as missingAnywhere, pastOver, seenBy, theirs, toldOnce, unreadOf } from './together';
import { unlisted, unlistedInWallet } from './unlisted';
import { waysOf } from './ways';

const part = <T>(work: (get: Get) => Answer<T>): Live<T> => live(account.whose, work);

// ---------------------------------------------------------------- what happened

interface Told {
  readonly rows: readonly Row[];
  readonly trades: readonly Trade[];
  /** The same trades, each with what its result is made of. */
  readonly ended: readonly Ended[];
  readonly untold: readonly Untold[];
  /** Those of `untold` of which only the funding isn't known. */
  readonly unshared: readonly Unshared[];
  /** What no list here will ever tell. */
  readonly gaps: readonly string[];
  /** What is still being asked for: the lists that didn't answer and have said nothing before, by name. A sum without them would be one of halves. */
  readonly coming: readonly string[];
  /** The same lists, as far as anything in here is made from them: beside a copied account only those of the exchange. */
  readonly silent: Listed['gaps'];
  /** What the account did before it was copied is still on its way, or not in these lists yet: every sum would be one of the few lines since. */
  readonly late: boolean;
  /** A deposit is told as moved from their own wallet before the wallet's list says so. */
  readonly likely: boolean;
  readonly fills: number;
  /** The moves that the lines are made of, for the purchases behind each sale. */
  readonly moved: readonly Moved[];
}
/** What no list here tells, by name: a network nobody reads, and what lies before the first line. */
function missing(get: Get, lists: Listed): string[] {
  const main = get(venueStatus).up?.chainId;
  const closed = lists.gaps.flatMap((one) => (one.unconnected ? [one.words] : []));
  const beside = lists.orders?.note ? [lists.orders.note] : [];
  const networks = lists.passages.flatMap(({ network, chainId, from, coins, behindSince }) => [
    ...(from === null && behindSince === undefined && (chainId === main || holdsOn(get, chainId))
      ? [`Your wallet transfers on ${network} aren’t listed`]
      : []),
    ...(from !== null && from > 0 ? [`Your wallet on ${network} is listed from ${dayDate(from)} on`] : []),
    ...(from !== null && coins ? [`On ${network} only ${coins.join(', ')} is listed`] : []),
  ]);
  return [...closed, ...networks, ...beside];
}
/**
 * The networks whose reader is behind the chain, each with the moment from which the wallet's moves are missing. `came`, as with a transfer that is seconds
 * old (`JUST_NOW`): it can take hours, and what trading made is the exchange's to say. Only a network fee of those moves isn't in the days until then.
 */
const lagging = ({ passages }: Listed): Listed['gaps'] =>
  passages.flatMap(({ network, chainId, behindSince: at }) => {
    if (at === undefined) return [];
    const day = at === null ? '' : dayDate(at);
    const since = at === null ? '' : ` since ${day === dayDate(Date.now()) ? clockTime(at) : `${day}, ${clockTime(at)}`}`;
    return [
      {
        of: 'wallet' as const,
        words: `Your wallet transfers on ${network}${since} are still loading`,
        chainId,
        came: true as const,
      },
    ];
  });
/** The first list without which nobody knows what was booked. What was paid in is no part of it. `trades`: only what the trades alone are made of. */
const unbooked = ({ silent }: Pick<Told, 'silent'>, trades = false): string | null =>
  silent.find((one) => !one.came && (!trades || one.of === 'trading'))?.words ?? null;
const unread = (words: string) => ({ missing: 'unread', why: `${words}.` }) as const;
// months of trades and funding: each list is made again only when something in it is new, and not at every new price
const counted = kept(({ fills, funding }: Pick<Listed, 'fills' | 'funding'>) => {
  const { ended, untold, unshared } = walked(fills, funding);
  return {
    ended,
    trades: ended.map(({ trade, fees, funding }) => ({ ...trade, costs: { fees: str(-fees), funding: str(funding) } })),
    untold,
    unshared,
  };
});
/** What their picture of now still counts as on its way. */
const flies = (get: Get): readonly string[] => [...someRead(get(flying))];
/** Their lines say so too, for the few seconds until the wallet shows it. Without one of them the same list goes on. */
const inFlight = (rows: readonly Row[], ids: readonly string[]): readonly Row[] =>
  rows.some((one) => one.state === 'done' && isFlying(one.id, ids))
    ? rows.map((one) => (one.state === 'done' && isFlying(one.id, ids) ? { ...one, state: 'on its way' as const } : one))
    : rows;
const OLDER = 'Funding of older trades is still loading';
type Lined = Pick<Listed, 'moved' | 'fills'> & { price: Parameters<typeof rowsOf>[1]; trades: readonly Trade[]; copied: boolean };
const lined = kept(({ moved, price, trades, fills, copied }: Lined) => {
  const orders = new Map<string, string>();
  for (const one of fills) if (one.venueClientOrderId) orders.set(one.fillId, one.venueClientOrderId);
  return rowsOf(moved, price, trades, orders, copied ? ['trading'] : undefined);
});
type Hours = { from: Time; to: Time };
/** Whose trades paid for the hours that wait for their amount: those that ended since, and those still open. */
const endedOwing = kept(({ from, to, ended, untold, unshared }: Hours & Pick<Told, 'ended' | 'untold' | 'unshared'>) => {
  // `untold` has those of `unshared` once more, and doesn't say when they began
  const told = new Set(unshared.map(({ trade }) => `${trade.market} ${trade.closedAt}`));
  const unsure = untold.filter((one) => !told.has(`${one.market} ${one.at}`));
  return owingFor(from, to, [
    ...[...ended, ...unshared].map(({ trade }) => trade),
    ...unsure.map(({ market, at }) => ({ market, openedAt: null, closedAt: at })),
  ]);
});
const openOwing = kept(({ from, to, held, since }: Hours & { held: readonly VenuePosition[]; since: ReadonlyMap<string, SoFar> | null }) =>
  owingFor(
    from,
    to,
    held.map(({ symbol }) => ({ market: symbol, openedAt: since?.get(symbol)?.from ?? null, closedAt: null })),
  ),
);
const owingOf = kept(({ past, open }: Record<'past' | 'open', readonly MarketId[]>) => [...new Set([...past, ...open])]);
const awaited = kept(({ rows, from, to, owing }: Hours & { rows: readonly Row[]; owing: readonly MarketId[] | null }) =>
  withPending(rows, from, to, owing),
);
function withOwed(get: Get, rows: readonly Row[], trades: Pick<Told, 'ended' | 'untold' | 'unshared'>): readonly Row[] {
  const hours = account.fundingPending(get);
  if (!hours) return rows;
  const held = account.orNull(account.heldPositions(get));
  const sums = get(account.soFars);
  const open = held && openOwing({ ...hours, held, since: 'value' in sums ? sums.value : null });
  return awaited({ ...hours, rows, owing: open && owingOf({ past: endedOwing({ ...hours, ...trades }), open }) });
}
const hasLikely = perObject((moved: readonly Moved[]) => moved.some((one) => one.likely));
const told = derive((get): Answer<Told> => {
  const lists = get(recalled);
  if (!has(lists)) return lists;
  const price = paidInTime(get, lists.value.moved);
  if (price === 'loading') return LOADING;
  const { fills, funding, moved } = lists.value;
  const { ended, trades, untold, unshared } = counted({ fills, funding });
  const late = !get(settled);
  // while nothing is there yet, "nothing has happened" would be wrong
  if (late && moved.length === 0) return LOADING;
  const copied = copyStands(get);
  if (!has(copied) && copied.missing === 'loading') return LOADING;
  // each line is right whosever account it is. Only what they come to isn't: beside a copy the person's own are in no sum
  const isCopied = has(copied) && copied.value;
  const { orders, ideas } = lists.value;
  const ours: Listed['gaps'] = [
    ...lagging(lists.value),
    ...(has(copied) ? [] : [{ of: 'trading' as const, words: COPY_UNREAD }]),
    ...(orders?.unread ? [{ of: 'orders' as const, words: orders.unread }] : []),
    ...(ideas ? [{ of: 'ideas' as const, words: ideas }] : []),
  ];
  const gaps = [...lists.value.gaps, ...ours];
  const booked = lined({ moved, price, trades, fills, copied: isCopied });
  return {
    ...lists,
    value: {
      rows: inFlight(withOwed(get, booked, { ended, untold, unshared }), flies(get)),
      trades,
      ended,
      untold,
      unshared,
      gaps: missing(get, lists.value),
      coming: [
        ...(late ? [isHere(get, Date.now()) ? OLDER : 'Older trades are still loading'] : []),
        ...gaps.flatMap((one) => (one.unconnected ? [] : [one.words])),
      ],
      silent: isCopied ? gaps.filter((one) => one.of === 'trading') : gaps,
      late,
      likely: !isCopied && hasLikely(moved),
      fills: fills.length,
      moved: isCopied ? cameIn(moved) : moved,
    },
  };
});

const heldNow = derive((get): Answer<readonly VenuePosition[]> => neverThere(get)?.held ?? account.heldPositions(get));
/** Their wallets beside the open one each tell what happened in them. Every line says which one it was in, and has a name that no line of another one has. */
const toldElsewhere = perObject((now: Told) =>
  perKey((key): Told => {
    const [address, name] = [key.slice(0, 42), key.slice(43)];
    const idOf = (id: string) => `${id}@${address}`;
    return {
      ...now,
      rows: now.rows.map((row): Row => {
        const { trade: _, ...one } = row;
        return {
          ...one,
          id: idOf(one.id),
          more: one.more === null ? name : `${one.more} · ${name}`,
          ...(one.move === undefined ? {} : { move: idOf(one.move) }),
          ...(one.order === undefined ? {} : { order: idOf(one.order) }),
          ...(one.parts === undefined ? {} : { parts: one.parts.map(idOf) }),
        };
      }),
      trades: now.trades.map((one) => ({ ...one, id: idOf(one.id) })),
    };
  }),
);
/** The moves between two of their own wallets stand in both lists, and are one line. */
const allTold = kept(({ key, ...all }: { key: string } & { [at: number]: Told }): Told => {
  const { names, lacks } = JSON.parse(key) as { readonly names: readonly (string | null)[]; readonly lacks: readonly string[] };
  const lists = Object.values<Told>(all);
  const crossed = toldOnce(lists.map(({ moved }) => moved));
  const each = lists.map((one, i) => {
    const again = crossed[i]!;
    const once = again.size === 0 ? one : { ...one, rows: one.rows.filter(({ id }) => !again.has(id)) };
    return names[i] == null ? once : toldElsewhere(once)(names[i]!);
  });
  const flat = <T>(of: (one: Told) => readonly T[]): readonly T[] => each.flatMap(of);
  const ends = (one: { readonly trade: Trade }) => one.trade.closedAt;
  return {
    rows: flat((one) => one.rows).toSorted((a, b) => b.at - a.at),
    trades: flat((one) => one.trades).toSorted((a, b) => b.closedAt - a.closedAt),
    ended: flat((one) => one.ended).toSorted((a, b) => ends(b) - ends(a)),
    untold: flat((one) => one.untold),
    unshared: flat((one) => one.unshared),
    gaps: [...new Set(flat((one) => one.gaps))],
    coming: [...new Set([...flat((one) => one.coming), ...lacks])],
    silent: [...flat((one) => one.silent), ...lacks.map((words) => ({ of: 'trading' as const, words }))],
    late: each.some((one) => one.late),
    likely: each.some((one) => one.likely),
    fills: Math.max(...each.map((one) => one.fills)),
    moved: flat((one) => one.moved),
  };
});
/** What happened in all their wallets, which is what the change of everything is made of. The trades that their habits are read from stay the open one's (`told`). */
const toldAll = derive((get): Answer<Told> => {
  const all = theirs(get);
  if (all === null) return get(told);
  const names: (string | null)[] = [];
  const read: Told[] = [];
  let [at, late] = [Infinity, false];
  for (const one of all) {
    const now = get(seenBy(one, told));
    if (!has(now)) return now;
    names.push(
      one.open ? null : `${one.address} ${one.ours ? 'INTAFACED wallet' : `Wallet ${one.address.slice(0, 6)}…${one.address.slice(-4)}`}`,
    );
    read.push(now.value);
    [at, late] = [Math.min(at, now.at), late || now.late === true];
  }
  // one that is blocked is named beside the total, and stays away for good: what the others did is told without it
  const lacks = unreadOf(get).flatMap(({ id, words }) => (id === 'wallet-others' ? [words] : []));
  return { value: allTold({ key: JSON.stringify({ names, lacks }), ...read }), at, ...(late ? { late } : {}) };
});
const heldAll = (get: Get): Answer<readonly VenuePosition[]> => {
  const all_ = theirs(get);
  if (all_ === null) return account.heldPositions(get);
  return all(
    all_.map((one) => get(seenBy(one, heldNow))),
    (...rows) => rows.flat(),
  );
};

/** External: Hyperliquid lists the newest 10,000 fills of an account and no older one. */
const MOST_FILLS = 10_000;
/** From the first day on. While a list of the exchange is missing nobody can say which trades there were. */
const everyOne = <T>(of: (now: Told) => T) =>
  part((get): Answer<T> => {
    const now = get(told);
    if (has(now) && now.value.late) return LOADING;
    const out = has(now) ? unbooked(now.value, true) : null;
    return out === null ? map(now, of) : unread(out);
  });
export const everyTrade = everyOne((now) => now.trades);
export const everyUntold = everyOne((now) => now.untold);
const sold = kept(({ rows }: Pick<Told, 'rows'>) => coinsSold(rows));
/** What came of the coins they sold, by market. */
export const everySold = everyOne(({ rows }) => sold({ rows }));
/**
 * What the reading of somebody's trades is made from: the same lines and the same trades that Activity shows. `cut`: there were older ones. `silent`: a
 * list didn't answer that isn't about trades, and a fee can stand in it.
 */
export const everyEnded = everyOne((now) => {
  const { ended, untold, rows, fills } = now;
  return { ended, untold, rows, cut: fills >= MOST_FILLS, silent: unbooked(now) !== null };
});

const [WEEK_AGO, feesSince] = [Date.parse(account.since), kept(feesIn)];
/** Every fee of the last days, of the same lines that Activity and `results` add up. While a list is missing that can hold one, nobody knows them. */
export const weekFees = part((get): Answer<readonly Paid[]> => {
  if (!isHere(get, WEEK_AGO)) return LOADING;
  const now = get(toldAll);
  const out = has(now) ? unbooked(now.value) : null;
  return out === null ? map(now, ({ rows }) => feesSince({ rows, since: WEEK_AGO })) : unread(out);
});

const JUST_NOW = 'Your latest transfers are still loading';
/** Money came or went so lately that a list which has to tell of it doesn't yet. Both are always asked: they remember what lay there before. */
const isJustNow = (get: Get, { likely }: Pick<Told, 'likely'>): boolean => [get(unlisted), get(unlistedInWallet), likely].some(Boolean);

const PAGE = 100;
type Shown = { count: number; whole: boolean; today: Time; unconnected: boolean };
const asked = perKeyLately((key): Live<Activity> & { older(): Promise<boolean> } => {
  const ask = JSON.parse(key) as ActivityAsk;
  let many = PAGE;
  const watchers = new Set<() => void>();
  const shown = {
    read: () => many,
    watch(onChange: () => void) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
  };
  // what trades and funding come to needs only the lists of the exchange, and of the orders from their own wallet
  const only = ask.what === 'trades' || ask.what === 'funding' || ask.market !== undefined;
  const found = kept(
    ({ rows, trades, count, gaps, coming: left, whole, today, unconnected }: Pick<Told, 'rows' | 'trades' | 'gaps' | 'coming'> & Shown) => {
      const { sums, ...all } = activityOf(rows, ask, count, gaps, today, trades);
      // funding is on the exchange's list alone
      const coming = ask.what === 'funding' ? left.filter((one) => !isBehind(one)) : left;
      // each line is right by itself, and what they come to together is only said once all of them are here
      return { ...all, sums: whole ? sums : null, ...(coming.length > 0 ? { coming } : {}), ...(unconnected ? { unconnected } : {}) };
    },
  );
  const lines = part((get) => {
    const count = get(shown);
    return map(get(toldAll), (now) => {
      const { rows, gaps, late } = now;
      const just = !only && isJustNow(get, now);
      const coming = just ? [...now.coming, JUST_NOW] : now.coming;
      const whole =
        !late &&
        !just &&
        (only
          ? !now.silent.some((one) => !one.came && (one.of === 'trading' || (one.of === 'orders' && ask.what !== 'funding')))
          : now.silent.length === 0);
      const unconnected = now.silent.some((one) => one.unconnected);
      return found({ rows, unconnected, trades: now.trades, count, gaps, coming, whole, today: begins(Date.now(), 'day') });
    });
  });
  return {
    ...lines,
    // every list is read whole, so older lines are here already and only have to be shown
    older() {
      const now = lines.read();
      if (!('value' in now) || !now.value.more) return Promise.resolve(false);
      many += PAGE;
      for (const watcher of watchers) watcher();
      return Promise.resolve(true);
    },
  };
});
const activity = ({ from, to, what, market, id, text }: ActivityAsk = {}) => asked(JSON.stringify({ from, to, what, market, id, text }));

/** The two ends of a range, as the change of everything has them. */
const everything = (range: Range) => pastOver(range);
const LONG = { '1D': 1, '1W': 7, '1M': 30, '3M': 91, '1Y': 365, ALL: Infinity } as const;

const resultsFor = perKey((range) => {
  const baseFor = kept(({ since, rows, trades }: { since: Time; rows: Told['rows']; trades: Told['trades'] }) =>
    resultsBaseOf(since, rows, trades),
  );
  const computed = kept(
    ({
      first,
      last,
      base,
      held,
    }: {
      first: Moment;
      last: Moment;
      base: ReturnType<typeof resultsBaseOf>;
      held: readonly { symbol: string; unrealisedPnl: string }[];
    }) =>
      resultsFromBase(
        first,
        last,
        base,
        held.map((one) => ({ market: one.symbol, profit: one.unrealisedPnl })),
      ),
  );
  return part((get) => {
    if (!isHere(get, beganBy(range as Range))) return LOADING;
    const now = get(toldAll);
    const out = has(now) ? unbooked(now.value) : null;
    if (out !== null) return unread(out);
    return all([answer(get(everything(range as Range))), now, heldAll(get)], ({ first, last }, now, held) => {
      const base = baseFor({ since: first.t, rows: now.rows, trades: now.trades });
      return computed({ first, last, base, held });
    });
  });
});
/**
 * Why no calendar can be made of these lines. An unknown wallet charge affects only its own period (`Day.missingFees`); every other missing input still blocks
 * it. One place for Activity and for Search: one old charge emptied Search for good while Activity went on (#23192).
 */
const uncountable = (rows: readonly Row[]): string | null => uncounted(rows.filter((one) => !one.missingFee));
const daysFor = perKey((key) => {
  const [range, by] = key.split(' ') as [Range, 'day' | 'week' | 'month'];
  const days = kept(({ rows, trades, since, today }: Pick<Told, 'rows' | 'trades'> & { since: Time; today: Time }) =>
    daysOf(rows, trades, since, today, by),
  );
  return part((get) => {
    const [now, past] = [get(toldAll), answer(get(everything(range)))];
    if (!has(now)) return now;
    if (now.value.late || (!has(past) && past.missing === 'loading')) return LOADING;
    const out = unbooked(now.value);
    if (out !== null) return unread(out);
    const time = Date.now();
    // what was booked stands in the lists also when nobody knows what everything was worth then, or only from later on: the days hold all of it, and add
    // up to the sum over them. A deposit alone begins no calendar.
    let earliest = time;
    for (const at of bookedOf(now.value.rows)) if (at < earliest) earliest = at;
    const first = Math.max(earliest - 1, time - LONG[range] * 86_400_000);
    // the first day is a whole one, like all the others: it says so, and every list of days then has the same sum for it
    const since = begins(has(past) ? Math.min(first, past.value.first.t) : first, by);
    const { rows, trades } = now.value;
    const why = uncountable(rows.filter((one) => one.at >= since));
    if (why !== null) return { missing: 'unread', why };
    return { ...now, value: days({ rows, trades, since, today: begins(time, 'day') }) };
  });
});

/**
 * The page with everything, from one reading: its days, its weeks, its trades and its first lines never come from two moments. It begins where
 * anything was booked first, so it doesn't wait for what everything was worth back then.
 */
const drawnOf = kept(
  ({ rows, trades, untold, gaps, today }: Pick<Told, 'rows' | 'trades' | 'untold' | 'gaps'> & { today: Time }): Drawn => {
    const { lines, more } = activityOf(rows, {}, PAGE, gaps, today);
    const why = uncountable(rows);
    if (why !== null) return { days: [], weeks: [], uncounted: why, trades, untold, lines, more, gaps };
    let first = today;
    for (const at of bookedOf(rows)) if (at < first) first = at;
    const by = (one: 'day' | 'week') => daysOf(rows, trades, first, today, one);
    return { days: by('day'), weeks: by('week'), trades, untold, lines, more, gaps };
  },
);
export const drawn = part((get): Answer<Drawn> => {
  const now = get(toldAll);
  if (!has(now)) return now;
  if (now.value.late) return LOADING;
  const out = unbooked(now.value);
  const { rows, trades, untold, gaps } = now.value;
  return out === null ? { ...now, value: drawnOf({ rows, trades, untold, gaps, today: begins(Date.now(), 'day') }) } : unread(out);
});

/** Charts use the kept prices, but only a page showing months needs to prepare the statements. */
// A room already mounted behind another listens for the first real request, without making one of its own.
let reveal: (statements: Money['statements']) => void;
const requested = new Promise<Money['statements']>((resolve) => {
  reveal = resolve;
});
export const monthly = later(async () => {
  const part = await import('./statements');
  reveal(part.statements);
  return part;
});
const dailyCash = later(() => import('./cash-day'));
const cashDay = perKey((day) => dailyCash.live((part) => part.cashDay(day)));
const months = monthly.live((part) => part.statements);
const behind = lazyLive(() => requested);
const preparedStatements: typeof months = {
  read: () => (monthly.here()?.statements ?? behind).read(),
  watch: behind.watch,
};
const statements: typeof months = {
  watch: months.watch,
  read() {
    // Search asks directly without watching. Fetch the code alone, never an account's answer in advance.
    if (!monthly.here()) void monthly.get().catch(() => undefined);
    return months.read();
  },
};

const yearsKept = kept(({ rows, trades, today }: Pick<Told, 'rows' | 'trades'> & { today: Time }) => yearsOf(rows, trades, today));
const years = part((get): Answer<readonly Year[]> => {
  const now = get(toldAll);
  if (!has(now)) return now;
  const { rows, trades, silent, late, fills } = now.value;
  if (late) return LOADING;
  if (silent[0]) return unread(silent[0].words);
  if (fills >= MOST_FILLS)
    return { missing: 'unread', why: 'The exchange no longer lists your oldest trades, so yearly totals are unknown.' };
  const why = uncounted(rows);
  if (why !== null) return { missing: 'unread', why };
  return { ...now, value: yearsKept({ rows, trades, today: begins(Date.now(), 'day') }) };
});

// ---------------------------------------------------------------- moving

export const payPlan = part(paydaySummary);
export const payFills = part((get) => map(get(listed), ({ fills }) => account.fillsOf(fills)));
const moves = part((get): Answer<readonly Move[]> =>
  map(get(listed), ({ moved }) => movesOf(moved, Date.now(), flies(get), [...someRead(get(landed))])),
);
/** Without the trades, which can take a while: those of the exchange's lists that say what came into trading and what left it, or nothing. */
const crossed = part((get): Answer<readonly Move[]> =>
  map(get(passing), (rows) => movesOf(rows, Date.now()).filter((one) => one.from.where === 'trading' || one.to.where === 'trading')),
);
const moveOn = perKey((key): Live<Move | null> => {
  const [id, at] = key.split('@0x') as [string, string | undefined];
  return part((get) => {
    const one = at === undefined ? undefined : theirs(get)?.find((each) => each.address === `0x${at}`);
    return map(answer(get(one ? seenBy(one, moves) : moves)), (rows) => rows.find((each) => each.id === (one ? id : key)) ?? null);
  });
});
const people = part((get): Answer<readonly Somebody[]> => map(get(listed), ({ moved }) => peopleOf(moved, names(get))));

const ways = part((get): Answer<readonly Way[]> => {
  const { address } = get(owner);
  const now = account.summary(get);
  if (address === null) return has(now) ? LOADING : now;
  if (!has(now) && now.missing === 'loading') return LOADING;
  const { up } = get(venueStatus);
  const [networks, route, bank] = [wallet(get), depositRoute(get), spending(get)];
  const terms = has(now) ? account.terms(now.value.asset)(get) : now;
  const into = bank ? intoSpending(get) : null;
  // Not read yet, or not running: then the wallet pays its network itself, and the review asks once more.
  const byUs = get(handsIn);
  const parts: readonly Answer<unknown>[] = [
    route,
    terms,
    ...(into ? [into] : []),
    ...networks.map((one) => one.coins),
    ...(bank ? [bank] : []),
  ];
  if (parts.some((one) => !has(one) && one.missing === 'loading')) return LOADING;
  const read = parts.flatMap((one) => (has(one) ? [one] : []));
  return {
    value: waysOf({
      address,
      exchange: keeperOf(up) ?? 'the exchange',
      route,
      networks,
      ownFee: (chainId) => {
        const now = answered(get(ownFee(address, chainId)));
        return has(now) ? now.value : null;
      },
      sentByUs: (coin) => has(byUs) && isHandedIn(byUs.value, address, coin),
      movedByUs: (coin) => has(byUs) && isHandedInHome(byUs.value, address, coin),
      leaves: has(now) ? account.withdrawable(get, now.value) : null,
      because: has(now) ? becauseOf(now.value) : [],
      stays: stays(up),
      dollar: has(now) ? coinName(now.value.asset) : 'USDC',
      terms,
      spending: bank && has(bank) ? { label: bank.value.label, leaves: bank.value.leaves } : null,
      staysHome: staysHome(get),
      into: into && has(into) && into.value ? { ...into.value, ...soonOf(into.value, get) } : null,
    }),
    at: read.length > 0 ? Math.min(...read.map((one) => one.at)) : Date.now(),
  };
});

// ---------------------------------------------------------------- what it costs

const HUNDREDTH = dec('0.0001')!;
const share = (bps: string | null | undefined): Dec | null => {
  const value = dec(bps);
  return value === null ? null : str(times(value, HUNDREDTH));
};
type Bps = { known: true; value: string } | { known: false };
const said = (one: Bps | undefined) => (one?.known ? share(one.value) : null);

/**
 * The markets by what they cost, the largest group first. One whose rate the exchange doesn't say is in none. A coin's rate is the person's own
 * (`coins`), which the list of markets doesn't hold, and of a coin we take our part only when it is sold.
 */
export function ratesOf(
  markets: readonly (Pick<VenueMarket, 'symbol' | 'kind' | 'makerFeeBps' | 'takerFeeBps'> & Partial<Pick<VenueMarket, 'feeTerms'>>)[],
  { trade, sale }: { readonly trade: Dec; readonly sale: Dec | null },
  coins?: { readonly makerFeeBps: Bps; readonly takerFeeBps: Bps },
): Fees['trading'] {
  const groups = new Map<string, { name: string; markets: string[]; now: Rate; waits: Rate }>();
  for (const one of markets) {
    const isCoin = one.kind === 'spot';
    const mine = (rate: VenueMarket['takerFeeBps'], own: Bps | undefined) => (isCoin && own ? ownRate(rate, one.feeTerms, own) : rate);
    const [now, waits] = [said(mine(one.takerFeeBps, coins?.takerFeeBps)), said(mine(one.makerFeeBps, coins?.makerFeeBps))];
    if (now === null || waits === null) continue;
    const ways: readonly (readonly [name: string, ours: Dec])[] = !isCoin
      ? [['Futures', trade]]
      : sale !== null && (dec(sale) ?? ZERO) === ZERO
        ? [['Coins to own', '0']]
        : [['Buying a coin', '0'], ...(sale === null ? [] : [['Selling a coin', sale] as const])];
    for (const [name, part] of ways) {
      const key = `${name} ${now} ${waits}`;
      const group = groups.get(key) ?? { name, markets: [], now: { exchange: now, ours: part }, waits: { exchange: waits, ours: part } };
      group.markets.push(one.symbol);
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.markets.length - a.markets.length);
}
type Tiers = VenuePublicFees['value']['schedule']['tiers'];
/** The first step down above this volume, with our part in it. Null: there is none, or the exchange doesn't say what it costs. */
function nextTier(tiers: Tiers, volume: Dec, ours: Dec): Fees['next'] {
  const next = (tiers ?? []).find((one) => (dec(one.fromVolume) ?? ZERO) > (dec(volume) ?? ZERO));
  const [now, waits] = [said(next?.perpetual.takerFeeBps), said(next?.perpetual.makerFeeBps)];
  return next && now !== null && waits !== null
    ? { volume: next.fromVolume, now: { exchange: now, ours }, waits: { exchange: waits, ours } }
    : null;
}
/** How much less of our part an order pays that can only wait. Nothing at all where it pays the same. */
function postOnly(up: Parameters<typeof oursOn>[0], ours: Dec): Pick<Fees, 'postOnly'> {
  const less = sub(dec(ours) ?? ZERO, dec(share(oursOn(up, 'waits'))) ?? dec(ours) ?? ZERO);
  return less > ZERO ? { postOnly: str(less) } : {};
}
const OURS_UNKNOWN = { missing: 'unread', why: 'Our trading fee is unknown right now.' } as const;

/** What somebody would pay who has traded nothing yet: for whoever has no account here to ask about. */
export function feesForAnybody({ schedule, ours, markets, withdrawal }: VenuePublicFees['value']): Fees | null {
  const up = { builder: ours && { ...ours, address: '' } };
  const trade = ours ? share(oursOn(up, 'trade')) : '0';
  if (trade === null) return null;
  const leaving = withdrawal?.asset === 'USDC' ? costOf({ fees: withdrawal }) : null;
  return {
    trading: ratesOf(markets, { trade, sale: ours ? share(oursOn(up, 'sale')) : '0' }),
    ...postOnly(up, trade),
    volume: null,
    next: nextTier(schedule.tiers, '0', trade),
    agreed: null,
    ...(leaving === null ? {} : { leaving: str(add(leaving.networkFee, leaving.beside)) }),
  };
}

const fees = part((get): Answer<Fees> => {
  if (get(firstStep)) {
    const now = answered(get(publicFees));
    if (!has(now)) return now;
    const value = feesForAnybody(now.value);
    return value ? { ...now, value } : OURS_UNKNOWN;
  }
  const { up } = get(venueStatus);
  const costs = account.tier(get);
  if (!up) return has(costs) ? LOADING : costs;
  // no agreement at all means that we take nothing. One that can't be read is not that
  const ours = up.builder ? share(oursOn(up, 'trade')) : '0';
  if (ours === null) return OURS_UNKNOWN;
  return all([costs, get(account.ownListing), account.feeMost(get)], (tier, markets, most) => {
    const volume = tier.account?.volume.known ? tier.account.volume.value : null;
    const limit = dec(most);
    const agreed = limit === null || limit === ZERO ? undefined : most;
    // A coin is sold at no more than they agreed to, as in its review.
    const sale = up.builder ? share(ourWayOut({ status: up, feeAgreed: agreed }, 'sale')) : '0';
    return {
      trading: ratesOf(markets, { trade: ours, sale }, tier.account?.spot),
      ...postOnly(up, ours),
      volume,
      next: volume === null ? null : nextTier(tier.schedule.tiers, volume, ours),
      agreed: agreed === undefined ? null : share(agreed),
    };
  });
});

/** So many trades they closed before we ask: who never traded can't know what an exchange's fee is, and this answer stands for good. */
const TRADED = 10;
/** Nobody is asked before they have traded for a while, without money to trade with, or once the exchange knows who brought them. */
const referral = part((get): Answer<Referral | null> => {
  const none = { value: null, at: 0 };
  if (!get(venueStatus).up?.referralCode) return none;
  // Beside a copied account the trades in the lists are somebody else's.
  const copied = copyStands(get);
  if (!has(copied)) return copied;
  if (copied.value) return none;
  return all([account.summary(get), account.referral(get), asKnown(get(everyTrade))], (now, { referredBy, takesOff, pays }, { length }) =>
    !referredBy && length >= TRADED && (dec(account.worthNow(now)) ?? ZERO) > ZERO ? { takesOff, bringsUs: pays } : null,
  );
});

// ---------------------------------------------------------------- on paper

type Paper = { name: string; type: string; text: string };
const CSV = 'text/csv;charset=utf-8';
const NOT_YET: Refused = { refused: 'money.unread', words: 'This can’t be read right now. Try again in a moment.' };
const ready = <T>(one: Live<T>): T | null => {
  const now = one.read();
  return 'value' in now ? now.value : null;
};
const DOLLARS: TaxAs = { method: 'fifo', currency: 'USD' };
/** A cent of a coin that no list explains is a rounding, and a dollar of it isn't. */
const SOME = dec('1')!;
/** Each sale with its purchases, in dollars and at the rate of each day. Without the rates somebody asked for there is no file: half of one looks whole. */
async function taxFile(year: Year, { rows, moved: all, ended, unshared }: Told, { method, currency }: TaxAs): Promise<string | Refused> {
  const [{ ratesSince, yearFile }, { TRADE_DAY_RATES, DAY_RATE_CURRENCIES }] = await Promise.all([
    import('./tax-file'),
    import('@intafaced/contracts/trade-day-rates-procedures'),
  ]);
  const moved = all.filter((one) => !one.open);
  const other = DAY_RATE_CURRENCIES.find((one) => one === currency && one !== 'USD');
  const last = Number(year.id);
  const first = ratesSince({ year, method, moved });
  const read = other
    ? await Promise.all(
        Array.from({ length: last - first + 1 }, (_, i) => api.read().call(TRADE_DAY_RATES, { currency: other, year: first + i })),
      )
    : [];
  const rates = read.flatMap((one) => (one.ok ? [one.data] : []));
  if (rates.length < read.length)
    return { refused: 'money.unread', words: `The daily rates for ${currency} can’t be read right now. Try again, or choose USD.` };
  const lies = ready(holdings) ?? [];
  const left = unexplained('trading', lies, moved);
  return yearFile({
    year,
    method,
    rates: other ? rates : null,
    moved,
    aside: new Set(rows.flatMap((one) => (one.aside ? [one.id] : []))),
    ended,
    unshared,
    unexplained: lies.flatMap(({ where, asset, price }) =>
      where === 'trading' && !isDollar(asset) && times(left.get(asset) ?? ZERO, dec(price) ?? ZERO) > SOME ? [asset] : [],
    ),
  });
}
async function file(of: Parameters<Money['file']>[0], taxAs: TaxAs = DOLLARS): Promise<Paper | Refused> {
  const who = () => account.whose((one) => one.read());
  const before = who();
  const saved = await import('./files').catch(() => null);
  if (!saved || before !== who()) return NOT_YET;
  const { activityFile, tradesFile, statementFile, NOT_REAL } = saved;
  const says = venueSays.read();
  if (!has(says)) return NOT_YET;
  const paper = (name: string, text: string): Paper => ({
    name: `intafaced-${name}.csv`,
    type: CSV,
    text: says.value?.venue.practice ? text + NOT_REAL : text,
  });
  const now = told.read();
  if ('statement' in of) {
    const one = ready(statements)?.find((row) => row.id === of.statement);
    return one ? paper(one.id, statementFile(one)) : NOT_YET;
  }
  if ('year' in of) {
    const one = ready(years)?.find((row) => row.id === of.year);
    if (!one || !has(now)) return NOT_YET;
    const text = await taxFile(one, now.value, taxAs).catch(() => NOT_YET);
    // Somebody else may have signed in while the rates came.
    if (before !== who()) return NOT_YET;
    return typeof text === 'string' ? paper(`tax-report-${one.id}`, text) : text;
  }
  if ('trades' in of) return paper('trades', tradesFile(of.trades, of.gaps));
  if (!has(now)) return NOT_YET;
  const { rows, gaps: left } = now.value;
  const coming = isJustNow((one) => one.read(), now.value) ? [...now.value.coming, JUST_NOW] : now.value.coming;
  const all = activityOf(rows, of.activity, rows.length, [...coming, ...left], Date.now(), now.value.trades);
  return paper('activity', activityFile(coming.length > 0 ? { ...all, sums: null } : all));
}

// ---------------------------------------------------------------- all of it

export type Sending = Pick<Money, 'preview' | 'review' | 'send' | 'reply' | 'refusesTo'>;
/** While nothing here can send money, it says so and does nothing. */
const CLOSED = 'Money can’t be moved from this page.';
const no: Refused = { refused: 'money.closed', words: CLOSED };
const nothing: MoneyPreview = {
  problems: [{ field: 'account', words: CLOSED, weight: 'stops' }],
  way: null,
  amount: null,
  fee: null,
  arrives: null,
  takes: null,
  from: null,
  to: null,
  risk: null,
};
const closed: Sending = {
  preview: () => nothing,
  review: () => Promise.resolve(no),
  send: () => Promise.resolve({ result: 'refused', code: no.refused, words: no.words }),
  reply: () => Promise.resolve(no),
};
export const moneyWith = (sending: Sending = closed, taxAs?: Money['taxAs']): Money => ({
  places,
  mayLeave,
  gaps,
  missing: missingAnywhere,
  elsewhere,
  ways,
  feeCoinFrom,
  moves,
  crossed,
  move: moveOn,
  people,
  name: call,
  results: resultsFor,
  days: (range, by = 'day') => daysFor(`${range} ${by}`),
  hasTraded: everyOne((now) => now.fills > 0),
  trades: everyTrade,
  untold: everyUntold,
  cut: everyOne((now) => now.fills >= MOST_FILLS),
  activity,
  cashDay,
  statements,
  preparedStatements,
  years,
  ...(taxAs ? { taxAs } : {}),
  file: (of) => file(of, (taxAs && ready(taxAs)) ?? DOLLARS),
  fees,
  referral,
  ...sending,
});
