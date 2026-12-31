/** `plug.money`: everything the money rooms read. What sends money is built apart and handed in, so that nothing here can move any. */
import { coinName } from '@intafaced/contracts/coin-name';
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { dec, str, times, ZERO } from '../../../data/decimal';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { Dec, Live, Range, Refused, Time, Trade } from '../../plug';
import type { Paid } from '../../plug/rest';
import type { Activity, ActivityAsk, Drawn, Fees, Money, MoneyPreview, Move, Rate, Somebody, Statement, Way, Year } from '../../plug/money';
import { dayDate } from '../../../shared/time';
import * as account from '../account';
import { feesIn } from '../rest/fees';
import { soonOf } from '../moves/sending/pace';
import { ownRate } from '../moves/coin-figures';
import { keeperOf, stays } from '../moves/sending/ways';
import { owner, venueSays, venueStatus } from '../services';
import { all, derive, has, kept, live, LOADING, map, perKey, perKeyLately, perObject, type Answer, type Get } from '../store';
import { walked, type Ended, type Unshared, type Untold } from '../trades-of';
import {
  activityFile,
  activityOf,
  begins,
  bookedOf,
  coinsSold,
  daysOf,
  NOT_REAL,
  resultsBaseOf,
  resultsFromBase,
  rowsOf,
  statementFile,
  uncounted,
  tradesFile,
  yearFile,
  yearsOf,
  type Row,
} from './activity';
import { copyStands } from './copied';
import { becauseOf, flying, gaps, have, mayLeave, places } from './index';
import { listed, passing, type Listed } from './lists';
import { keep, keptMonths } from './months-kept';
import { recalled } from './recalled';
import { keptAlone, monthsOf } from './months';
import { spendingThen, withSpendingOf } from './months-spending';
import { isFlying, movesOf, peopleOf } from './moves';
import type { Moved } from './moved';
import { call, names } from './named';
import { within, type Past } from './past';
import { depositRoute, intoSpending, spending, wallet, summary as paydaySummary } from './reads';
import { isHere, settled, whichOne } from './settled';
import { answer, beganBy, holdsOn, paidAt, pastFor, usesSpending } from './then';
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
}
/** What no list here tells, by name: a network nobody reads, and what lies before the first line. */
function missing(get: Get, lists: Listed): string[] {
  const main = get(venueStatus).up?.chainId;
  return lists.passages.flatMap(({ network, chainId, from, coins }) => [
    ...(from === null && (chainId === main || holdsOn(get, chainId)) ? [`What moves in your wallet on ${network} isn’t listed`] : []),
    ...(from !== null && from > 0 ? [`Your wallet on ${network} is listed from ${dayDate(from)} on`] : []),
    ...(from !== null && coins ? [`On ${network} only ${coins.join(', ')} is listed`] : []),
  ]);
}
/** The first list without which nobody knows what was booked. What was paid in is no part of it. `trades`: only what the trades alone are made of. */
const unbooked = ({ silent }: Pick<Told, 'silent'>, trades = false): string | null =>
  silent.find((one) => !one.came && (!trades || one.of === 'trading'))?.words ?? null;
const unread = (words: string) => ({ missing: 'unread', why: `${words}.` }) as const;
// months of trades and funding: each list is made again only when something in it is new, and not at every new price
const counted = kept(({ fills, funding }: Pick<Listed, 'fills' | 'funding'>) => {
  const { ended, untold, unshared } = walked(fills, funding);
  return { ended, trades: ended.map((one) => one.trade), untold, unshared };
});
/** What their picture of now still counts as on its way. */
const flies = (get: Get): readonly string[] => {
  const now = get(flying);
  return 'value' in now ? now.value : [];
};
/** Their lines say so too, for the few seconds until the wallet shows it. Without one of them the same list goes on. */
const inFlight = (rows: readonly Row[], ids: readonly string[]): readonly Row[] =>
  rows.some((one) => one.state === 'done' && isFlying(one.id, ids))
    ? rows.map((one) => (one.state === 'done' && isFlying(one.id, ids) ? { ...one, state: 'on its way' as const } : one))
    : rows;
const OLDER = 'What older trades paid in funding is still being read';
type Lined = Pick<Listed, 'moved' | 'fills'> & { price: Parameters<typeof rowsOf>[1]; trades: readonly Trade[]; copied: boolean };
const lined = kept(({ moved, price, trades, fills, copied }: Lined) => {
  const orders = new Map<string, string>();
  for (const one of fills) if (one.venueClientOrderId) orders.set(one.fillId, one.venueClientOrderId);
  return rowsOf(moved, price, trades, orders, copied ? ['trading'] : undefined);
});
const hasLikely = perObject((moved: readonly Moved[]) => moved.some((one) => one.likely));
const told = derive((get): Answer<Told> => {
  const lists = get(recalled);
  if (!has(lists)) return lists;
  const price = paidAt(get, lists.value.moved);
  if (price === 'loading') return LOADING;
  const { fills, funding, moved } = lists.value;
  const { ended, trades, untold, unshared } = counted({ fills, funding });
  const late = !get(settled);
  // while nothing is there yet, "nothing has happened" would be wrong
  if (late && moved.length === 0) return LOADING;
  const copied = copyStands(get);
  if (!has(copied)) return copied;
  return {
    ...lists,
    value: {
      rows: inFlight(lined({ moved, price, trades, fills, copied: copied.value }), flies(get)),
      trades,
      ended,
      untold,
      unshared,
      gaps: missing(get, lists.value),
      coming: [
        ...(late ? [isHere(get, Date.now()) ? OLDER : 'Older trades are still being read'] : []),
        ...lists.value.gaps.map((one) => one.words),
      ],
      silent: copied.value ? lists.value.gaps.filter((one) => one.of === 'trading') : lists.value.gaps,
      late,
      likely: !copied.value && hasLikely(moved),
      fills: fills.length,
    },
  };
});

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
  const now = get(told);
  const out = has(now) ? unbooked(now.value) : null;
  return out === null ? map(now, ({ rows }) => feesSince({ rows, since: WEEK_AGO })) : unread(out);
});

const JUST_NOW = 'What came in or went out just now is still being read';
/** Money came or went so lately that a list which has to tell of it doesn't yet. Both are always asked: they remember what lay there before. */
const isJustNow = (get: Get, { likely }: Pick<Told, 'likely'>): boolean => [get(unlisted), get(unlistedInWallet), likely].some(Boolean);

const PAGE = 100;
type Shown = { count: number; whole: boolean; today: Time };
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
  // what trades and funding come to needs only the lists of the exchange
  const only = ask.what === 'trades' || ask.what === 'funding' || ask.market !== undefined;
  const found = kept(({ rows, trades, count, gaps, coming, whole, today }: Pick<Told, 'rows' | 'trades' | 'gaps' | 'coming'> & Shown) => {
    const { sums, ...all } = activityOf(rows, ask, count, gaps, today, trades);
    // each line is right by itself, and what they come to together is only said once all of them are here
    return { ...all, sums: whole ? sums : null, ...(coming.length > 0 ? { coming } : {}) };
  });
  const lines = part((get) => {
    const count = get(shown);
    return map(get(told), (now) => {
      const { rows, gaps, late } = now;
      const just = !only && isJustNow(get, now);
      const coming = just ? [...now.coming, JUST_NOW] : now.coming;
      const whole = !late && !just && (only ? unbooked(now, true) === null : now.silent.length === 0);
      return found({ rows, trades: now.trades, count, gaps, coming, whole, today: begins(Date.now(), 'day') });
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

const everything = (range: Range) => pastFor(`${range} everything`);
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
      first: ReturnType<typeof within>[number];
      last: ReturnType<typeof within>[number];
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
    const now = get(told);
    const out = has(now) ? unbooked(now.value) : null;
    if (out !== null) return unread(out);
    return all([answer(get(everything(range as Range))), now, account.heldPositions(get)], (past, now, held) => {
      const moments = within(past, range as Range);
      const first = moments[0]!;
      const base = baseFor({ since: first.t, rows: now.rows, trades: now.trades });
      return computed({ first, last: moments.at(-1)!, base, held });
    });
  });
});
const daysFor = perKey((key) => {
  const [range, by] = key.split(' ') as [Range, 'day' | 'week' | 'month'];
  const days = kept(({ rows, trades, since, today }: Pick<Told, 'rows' | 'trades'> & { since: Time; today: Time }) =>
    daysOf(rows, trades, since, today, by),
  );
  return part((get) => {
    const [now, past] = [get(told), answer(get(everything(range)))];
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
    const since = begins(has(past) ? Math.min(first, within(past.value, range)[0]!.t) : first, by);
    const why = uncounted(now.value.rows.filter((one) => one.at >= since));
    if (why !== null) return { missing: 'unread', why };
    const { rows, trades } = now.value;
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
    // An unknown wallet charge affects only its period. Other missing inputs still block a complete reading.
    const why = rows.find((row) => row.uncounted && !row.missingFee)?.uncounted;
    if (why) return { days: [], weeks: [], uncounted: why, trades, untold, lines, more, gaps };
    let first = today;
    for (const at of bookedOf(rows)) if (at < first) first = at;
    const by = (one: 'day' | 'week') => daysOf(rows, trades, first, today, one);
    return { days: by('day'), weeks: by('week'), trades, untold, lines, more, gaps };
  },
);
export const drawn = part((get): Answer<Drawn> => {
  const now = get(told);
  if (!has(now)) return now;
  if (now.value.late) return LOADING;
  const out = unbooked(now.value);
  const { rows, trades, untold, gaps } = now.value;
  return out === null ? { ...now, value: drawnOf({ rows, trades, untold, gaps, today: begins(Date.now(), 'day') }) } : unread(out);
});

/** A correction that is gone again a moment later was a list that came late. So a new one waits this long, and until then what was told last stays. */
const STANDS_MS = 20_000;
interface Standing {
  /** Whose it is, and after which month. */
  readonly whose: string;
  readonly corrected: Dec;
  readonly value: readonly Statement[];
  readonly other: Dec;
  readonly since: Time;
}
let standing: Standing | null = null;
function standingNow(whose: string, corrected: Dec, value: readonly Statement[]): readonly Statement[] {
  const last = standing?.whose === whose ? standing : null;
  const since = last?.other === corrected ? last.since : Date.now();
  const waits = last && corrected !== '0' && corrected !== last.corrected && Date.now() - since < STANDS_MS;
  standing = waits ? { ...last, other: corrected, since } : { whose, corrected, value, other: corrected, since };
  return standing.value;
}
const UNREAD: KeptMonths = { opening: null, months: [] };
const COUNTED_ANEW = 'The months that are kept for you can’t be read right now, so these figures were counted anew.';
const monthsNow = kept(({ past, months }: { past: Past; months: KeptMonths | null }) =>
  months ? monthsOf(past, months) : monthsOf({ ...past, note: past.note === null ? COUNTED_ANEW : `${COUNTED_ANEW} ${past.note}` }, UNREAD),
);
/** Every place but Spending, as the months are kept. */
const paper = part((get): Answer<readonly Statement[]> => {
  const [past, own] = [answer(get(pastFor('ALL recorded'))), get(keptMonths)];
  // Nothing is said while the past, or a price of it, is still being read: a month would begin with now.
  if (!get(settled) || own === 'loading' || (has(past) && past.value.waiting)) return LOADING;
  if (!has(past))
    return past.missing === 'loading' || !own?.months?.months.length
      ? past
      : { value: keptAlone(own.months, past.why).statements, at: Date.now() };
  const { statements: told, next, corrected } = monthsNow({ past: past.value, months: own?.months ?? null });
  const value = standingNow(`${whichOne(get)} ${own?.months?.months.at(-1)?.id ?? ''}`, corrected, told);
  if (value !== told) return { ...past, value, late: true };
  // whoever has a first month that is kept has months: an empty list would tell them that no money ever came
  if (told.length === 0 && own?.months?.opening)
    return { missing: 'unread', why: past.value.stopped ?? past.value.note ?? 'Some prices of that time are missing.' };
  // nor whoever has money and no month yet: the exchange's record of a new account begins half a minute later
  if (told.length === 0 && (past.value.moments.at(-1)?.worth ?? ZERO) > ZERO)
    return { missing: 'unread', why: past.value.stopped ?? 'Your first month has only just begun.' };
  if (own?.months && next && !past.late && !past.value.partial) keep(own.whose, next);
  return { ...past, value };
});
const whole = kept(withSpendingOf);
/** The same with Spending in them. While the bank can't tell its past, the months stay as they are kept, and their note says what is missing. */
const statements = part((get): Answer<readonly Statement[]> => {
  const told = answer(get(paper));
  if (!has(told) || told.value.length === 0) return told;
  const [bank, lists, seen] = [spending(get), get(listed), answer(get(have))];
  if (!has(lists) || !has(seen) || seen.value.copied || (bank === null && !usesSpending(lists.value.moved))) return told;
  // what lies there now is in no total while it can't be read, and zero isn't what lies there
  if (bank !== null && !has(bank)) return bank.missing === 'loading' ? LOADING : told;
  // without one of the lists, a move out of the person's own trading would read as money from somebody else. The picture can be of the moment before
  if (lists.value.gaps.length > 0 || seen.value.gaps.some(({ id }) => id === 'between' || id === 'spending')) return told;
  const { now, at } = spendingThen(get, told.value);
  if (!has(now)) return now.missing === 'loading' ? LOADING : told;
  return { ...told, value: whole({ months: told.value, said: now.value, at, moved: lists.value.moved, holdings: seen.value.holdings }) };
});
const yearsKept = kept(({ rows, trades, today }: Pick<Told, 'rows' | 'trades'> & { today: Time }) => yearsOf(rows, trades, today));
const years = part((get): Answer<readonly Year[]> => {
  const now = get(told);
  if (!has(now)) return now;
  const { rows, trades, silent, late, fills } = now.value;
  if (late) return LOADING;
  if (silent[0]) return unread(silent[0].words);
  if (fills >= MOST_FILLS)
    return { missing: 'unread', why: 'The exchange no longer lists your oldest trades, so a year can’t be added up.' };
  const why = uncounted(rows);
  if (why !== null) return { missing: 'unread', why };
  return { ...now, value: yearsKept({ rows, trades, today: begins(Date.now(), 'day') }) };
});

// ---------------------------------------------------------------- moving

export const payPlan = part(paydaySummary);
export const payFills = part((get) => map(get(listed), ({ fills }) => account.fillsOf(fills)));
const moves = part((get): Answer<readonly Move[]> => map(get(listed), ({ moved }) => movesOf(moved, Date.now(), flies(get))));
/** Without the trades, which can take a while: those of the exchange's lists that say what came into trading and what left it, or nothing. */
const crossed = part((get): Answer<readonly Move[]> =>
  map(get(passing), (rows) => movesOf(rows, Date.now()).filter((one) => one.from.where === 'trading' || one.to.where === 'trading')),
);
const moveOn = perKey((id): Live<Move | null> =>
  part((get) => map(answer(get(moves)), (rows) => rows.find((one) => one.id === id) ?? null)),
);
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
      leaves: has(now) ? account.withdrawable(get, now.value) : null,
      because: has(now) ? becauseOf(now.value) : [],
      stays: stays(up),
      dollar: has(now) ? coinName(now.value.asset) : 'USDC',
      terms,
      spending: bank && has(bank) ? { label: bank.value.label, leaves: bank.value.leaves } : null,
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
  markets: readonly Pick<VenueMarket, 'symbol' | 'kind' | 'makerFeeBps' | 'takerFeeBps' | 'feeTerms'>[],
  ours: Dec,
  coins?: { readonly makerFeeBps: Bps; readonly takerFeeBps: Bps },
): Fees['trading'] {
  const groups = new Map<string, { name: string; markets: string[]; now: Rate; waits: Rate }>();
  for (const one of markets) {
    const isCoin = one.kind === 'spot';
    const mine = (rate: VenueMarket['takerFeeBps'], own: Bps | undefined) => (isCoin && own ? ownRate(rate, one.feeTerms, own) : rate);
    const [now, waits] = [said(mine(one.takerFeeBps, coins?.takerFeeBps)), said(mine(one.makerFeeBps, coins?.makerFeeBps))];
    if (now === null || waits === null) continue;
    const ways: readonly (readonly [name: string, ours: Dec])[] = !isCoin
      ? [['Futures', ours]]
      : (dec(ours) ?? ZERO) === ZERO
        ? [['Coins to own', '0']]
        : [
            ['Buying a coin', '0'],
            ['Selling a coin', ours],
          ];
    for (const [name, part] of ways) {
      const key = `${name} ${now} ${waits}`;
      const group = groups.get(key) ?? { name, markets: [], now: { exchange: now, ours: part }, waits: { exchange: waits, ours: part } };
      group.markets.push(one.symbol);
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.markets.length - a.markets.length);
}
const fees = part((get): Answer<Fees> => {
  const { up } = get(venueStatus);
  const costs = account.tier(get);
  if (!up) return has(costs) ? LOADING : costs;
  // no agreement at all means that we take nothing. One that can't be read is not that
  const ours = up.builder ? share(up.builder.feeBps) : '0';
  if (ours === null) return { missing: 'unread', why: 'What we take of a trade can’t be read right now.' };
  return all([costs, get(account.ownListing), account.feeMost(get)], (tier, markets, most) => {
    const volume = tier.account?.volume.known ? tier.account.volume.value : null;
    const next = (tier.schedule.tiers ?? []).find((one) => volume !== null && (dec(one.fromVolume) ?? ZERO) > (dec(volume) ?? ZERO));
    const [now, waits] = [said(next?.perpetual.takerFeeBps), said(next?.perpetual.makerFeeBps)];
    const limit = dec(most);
    return {
      trading: ratesOf(markets, ours, tier.account?.spot),
      volume,
      next:
        next && now !== null && waits !== null
          ? { volume: next.fromVolume, now: { exchange: now, ours }, waits: { exchange: waits, ours } }
          : null,
      agreed: limit === null || limit === ZERO ? null : share(most),
    };
  });
});

// ---------------------------------------------------------------- on paper

type Paper = { name: string; type: string; text: string };
const CSV = 'text/csv;charset=utf-8';
const NOT_YET: Refused = { refused: 'money.unread', words: 'It can’t be read right now. Try again in a moment.' };
const ready = <T>(one: Live<T>): T | null => {
  const now = one.read();
  return 'value' in now ? now.value : null;
};
function file(of: Parameters<Money['file']>[0]): Promise<Paper | Refused> {
  const says = venueSays.read();
  if (!has(says)) return Promise.resolve(NOT_YET);
  const paper = (name: string, text: string): Paper => ({
    name: `intafaced-${name}.csv`,
    type: CSV,
    text: says.value?.venue.practice ? text + NOT_REAL : text,
  });
  const now = told.read();
  if ('statement' in of) {
    const one = ready(statements)?.find((row) => row.id === of.statement);
    return Promise.resolve(one ? paper(one.id, statementFile(one)) : NOT_YET);
  }
  if ('year' in of) {
    const one = ready(years)?.find((row) => row.id === of.year);
    return Promise.resolve(one && has(now) ? paper(one.id, yearFile(one, now.value.trades, now.value.unshared)) : NOT_YET);
  }
  if ('trades' in of) return Promise.resolve(paper('trades', tradesFile(of.trades, of.gaps)));
  if (!has(now)) return Promise.resolve(NOT_YET);
  const { rows, gaps: left } = now.value;
  const coming = isJustNow((one) => one.read(), now.value) ? [...now.value.coming, JUST_NOW] : now.value.coming;
  const all = activityOf(rows, of.activity, rows.length, [...coming, ...left], Date.now(), now.value.trades);
  return Promise.resolve(paper('activity', activityFile(coming.length > 0 ? { ...all, sums: null } : all)));
}

// ---------------------------------------------------------------- all of it

export type Sending = Pick<Money, 'preview' | 'review' | 'send' | 'reply'>;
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
export const moneyWith = (sending: Sending = closed): Money => ({
  places,
  mayLeave,
  gaps,
  ways,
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
  statements,
  years,
  file,
  fees,
  ...sending,
});
