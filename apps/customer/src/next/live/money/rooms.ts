/** `plug.money`: everything the money rooms read. What sends money is built apart and handed in, so that nothing here can move any. */
import { coinName } from '@intafaced/contracts/coin-name';
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { dec, str, times, ZERO } from '../../../data/decimal';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { Dec, Live, Range, Refused, Time, Trade } from '../../plug';
import type { Activity, ActivityAsk, Fees, Money, MoneyPreview, Move, Rate, Somebody, Statement, Way, Year } from '../../plug/money';
import { dayDate } from '../../../shared/time';
import * as account from '../account';
import { soonOf } from '../moves/sending/pace';
import { keeperOf, stays } from '../moves/sending/ways';
import { owner, venueSays, venueStatus } from '../services';
import { all, derive, has, kept, live, LOADING, map, perKey, perKeyLately, type Answer, type Get } from '../store';
import { walked, type Ended, type Untold } from '../trades-of';
import {
  activityFile,
  activityOf,
  begins,
  bookedOf,
  coinsSold,
  daysOf,
  NOT_REAL,
  resultsOf,
  rowsOf,
  statementFile,
  uncounted,
  yearFile,
  yearsOf,
  type Row,
} from './activity';
import { copyStands } from './copied';
import { gaps, mayLeave, places } from './index';
import { listed, type Listed } from './lists';
import { keep, keptMonths } from './months-kept';
import { keptAlone, monthsOf } from './months';
import { movesOf, peopleOf } from './moves';
import { call, names } from './named';
import { within, type Past } from './past';
import { depositRoute, intoSpending, spending, wallet } from './reads';
import { isHere, settled } from './settled';
import { answer, beganBy, holdsOn, paidAt, pastFor } from './then';
import { waysOf } from './ways';

const part = <T>(work: (get: Get) => Answer<T>): Live<T> => live(account.whose, work);

// ---------------------------------------------------------------- what happened

interface Told {
  readonly rows: readonly Row[];
  readonly trades: readonly Trade[];
  /** The same trades, each with what its result is made of. */
  readonly ended: readonly Ended[];
  readonly untold: readonly Untold[];
  readonly gaps: readonly string[];
  /** The list of the exchange that didn't answer: without it nobody knows what was booked. */
  readonly silent: string | null;
  /** The same without the lists of what was paid in, which no day's result needs. */
  readonly unbooked: string | null;
  /** What the account did before it was copied is still on its way, or not in these lists yet: every sum would be one of the few lines since. */
  readonly late: boolean;
  readonly fills: number;
}
/** What no list here tells, by name: a list that didn't answer, a network nobody reads, and what lies before the first line. */
function missing(get: Get, lists: Listed): string[] {
  const main = get(venueStatus).up?.chainId;
  return [
    ...lists.gaps.map((one) => one.words),
    ...lists.passages.flatMap(({ network, chainId, from, coins }) => [
      ...(from === null && (chainId === main || holdsOn(get, chainId)) ? [`What moves in your wallet on ${network} isn’t listed`] : []),
      ...(from !== null && from > 0 ? [`Your wallet on ${network} is listed from ${dayDate(from)} on`] : []),
      ...(from !== null && coins ? [`On ${network} only ${coins.join(', ')} is listed`] : []),
    ]),
  ];
}
// months of trades and funding: each list is made again only when something in it is new, and not at every new price
const counted = kept(({ fills, funding }: Pick<Listed, 'fills' | 'funding'>) => {
  const { ended, untold } = walked(fills, funding);
  return { ended, trades: ended.map((one) => one.trade), untold };
});
const OLDER = 'What older trades paid in funding is still being read';
type Lined = Pick<Listed, 'moved' | 'fills'> & { price: Parameters<typeof rowsOf>[1]; trades: readonly Trade[]; copied: boolean };
const lined = kept(({ moved, price, trades, fills, copied }: Lined) => {
  const orders = new Map(fills.flatMap((one) => (one.venueClientOrderId ? [[one.fillId, one.venueClientOrderId]] : [])));
  return rowsOf(moved, price, trades, orders, copied ? ['trading'] : undefined);
});
const told = derive((get): Answer<Told> => {
  const lists = get(listed);
  if (!has(lists)) return lists;
  const price = paidAt(get, lists.value.moved);
  if (price === 'loading') return LOADING;
  const { fills, funding, moved } = lists.value;
  const { ended, trades, untold } = counted({ fills, funding });
  const late = !get(settled);
  // while nothing is there yet, "nothing has happened" would be wrong
  if (late && moved.length === 0) return LOADING;
  const copied = copyStands(get);
  if (!has(copied)) return copied;
  return {
    ...lists,
    value: {
      rows: lined({ moved, price, trades, fills, copied: copied.value }),
      trades,
      ended,
      untold,
      gaps: [...(late ? [isHere(get, Date.now()) ? OLDER : 'Older trades are still being read'] : []), ...missing(get, lists.value)],
      silent: lists.value.gaps.find((one) => one.of === 'trading')?.words ?? null,
      unbooked: lists.value.gaps.find((one) => one.of === 'trading' && !one.came)?.words ?? null,
      late,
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
    if (has(now) && now.value.unbooked !== null) return { missing: 'unread', why: `${now.value.unbooked}.` };
    return map(now, of);
  });
export const everyTrade = everyOne((now) => now.trades);
export const everyUntold = everyOne((now) => now.untold);
const sold = kept(({ rows }: Pick<Told, 'rows'>) => coinsSold(rows));
/** What came of the coins they sold, by market. */
export const everySold = everyOne(({ rows }) => sold({ rows }));
/** What the reading of somebody's trades is made from: the same lines and the same trades that Activity shows. `cut`: there were older ones. */
export const everyEnded = everyOne(({ ended, untold, rows, fills }) => ({ ended, untold, rows, cut: fills >= MOST_FILLS }));

const PAGE = 100;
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
  const found = kept(({ rows, count, gaps, today }: Pick<Told, 'rows' | 'gaps'> & { count: number; today: Time }) =>
    activityOf(rows, ask, count, gaps, today),
  );
  const lines = part((get) => {
    const count = get(shown);
    return map(get(told), ({ rows, gaps }) => found({ rows, count, gaps, today: begins(Date.now(), 'day') }));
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
  const computed = kept(
    ({
      first,
      last,
      rows,
      trades,
      held,
    }: {
      first: ReturnType<typeof within>[number];
      last: ReturnType<typeof within>[number];
      rows: Told['rows'];
      trades: Told['trades'];
      held: readonly { symbol: string; unrealisedPnl: string }[];
    }) =>
      resultsOf(
        first,
        last,
        rows,
        trades,
        held.map((one) => ({ market: one.symbol, profit: one.unrealisedPnl })),
      ),
  );
  return part((get) => {
    if (!isHere(get, beganBy(range as Range))) return LOADING;
    return all([answer(get(everything(range as Range))), get(told), account.heldPositions(get)], (past, now, held) => {
      const moments = within(past, range as Range);
      return computed({ first: moments[0]!, last: moments.at(-1)!, rows: now.rows, trades: now.trades, held });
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
    if (now.value.unbooked !== null) return { missing: 'unread', why: `${now.value.unbooked}.` };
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

/** A correction that is gone again a moment later was a list that came late, so a new one waits this long. */
const STANDS_MS = 60_000;
/** `whose`: whose it is, and after which month. */
let correction: { readonly whose: string; readonly told: Dec; readonly other: Dec; readonly since: Time } | null = null;
function correctionStands(whose: string, now: Dec): boolean {
  const last = correction?.whose === whose ? correction : null;
  if (!last || last.told === now) correction = { whose, told: now, other: now, since: 0 };
  else if (last.other !== now) correction = { ...last, other: now, since: Date.now() };
  else if (Date.now() - last.since >= STANDS_MS) correction = { ...last, told: now };
  return correction!.told === now;
}
const UNREAD: KeptMonths = { opening: null, months: [] };
const COUNTED_ANEW = 'The months that are kept for you can’t be read right now, so these figures were counted anew.';
const monthsNow = kept(({ past, months }: { past: Past; months: KeptMonths | null }) =>
  months ? monthsOf(past, months) : monthsOf({ ...past, note: past.note === null ? COUNTED_ANEW : `${COUNTED_ANEW} ${past.note}` }, UNREAD),
);
const statements = part((get): Answer<readonly Statement[]> => {
  const [past, own] = [answer(get(pastFor('ALL recorded'))), get(keptMonths)];
  const probe = (word: string) => console.info(`PROBE ${Math.round(performance.now())} ${word}`);
  if (!get(settled) || own === 'loading' || !has(past) || past.value.waiting)
    probe(
      `waits settled=${get(settled)} own=${own === 'loading'} past=${has(past) ? `here waiting=${!!past.value.waiting}` : `${past.missing} ${'why' in past ? past.why : ''}`}`,
    );
  // Nothing is said while the past, or a price of it, is still being read: a month would begin with now.
  if (!get(settled) || own === 'loading' || (has(past) && past.value.waiting)) return LOADING;
  if (!has(past))
    return past.missing === 'loading' || !own?.months?.months.length
      ? past
      : { value: keptAlone(own.months, past.why).statements, at: Date.now() };
  const { statements: told, next, corrected } = monthsNow({ past: past.value, months: own?.months ?? null });
  probe(
    `counted corrected=${corrected} late=${!!past.late} partial=${!!past.value.partial} next=${next?.months.length ?? 'none'} note=${told[0]?.note ?? ''}`,
  );
  if (!correctionStands(`${own?.whose ?? ''} ${own?.months?.months.at(-1)?.id ?? ''}`, corrected)) return LOADING;
  if (own?.months && next && !past.late && !past.value.partial) keep(own.whose, next);
  return { ...past, value: told };
});
const yearsKept = kept(({ rows, trades, today }: Pick<Told, 'rows' | 'trades'> & { today: Time }) => yearsOf(rows, trades, today));
const years = part((get): Answer<readonly Year[]> => {
  const now = get(told);
  if (!has(now)) return now;
  const { rows, trades, silent, late, fills } = now.value;
  if (late) return LOADING;
  if (silent !== null) return { missing: 'unread', why: `${silent}.` };
  if (fills >= MOST_FILLS)
    return { missing: 'unread', why: 'The exchange no longer lists your oldest trades, so a year can’t be added up.' };
  const why = uncounted(rows);
  if (why !== null) return { missing: 'unread', why };
  return { ...now, value: yearsKept({ rows, trades, today: begins(Date.now(), 'day') }) };
});

// ---------------------------------------------------------------- moving

const moves = part((get): Answer<readonly Move[]> => map(get(listed), ({ moved }) => movesOf(moved, Date.now())));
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

const agreed = account.own(
  (one) => `next-builder-fee:${one}`,
  (from, one, signal) => from.builderFeeApproval(one, signal),
  60_000,
);
/** The markets by what they cost, the largest group first. One whose rate the exchange doesn't say is in none. */
export function ratesOf(
  markets: readonly Pick<VenueMarket, 'symbol' | 'kind' | 'makerFeeBps' | 'takerFeeBps'>[],
  ours: Dec,
): Fees['trading'] {
  const groups = new Map<string, { name: string; markets: string[]; now: Rate; waits: Rate }>();
  for (const one of markets) {
    const [now, waits] = [said(one.takerFeeBps), said(one.makerFeeBps)];
    if (now === null || waits === null) continue;
    const key = `${one.kind} ${now} ${waits}`;
    const group = groups.get(key) ?? {
      name: one.kind === 'spot' ? 'Coins' : 'Futures',
      markets: [],
      now: { exchange: now, ours },
      waits: { exchange: waits, ours },
    };
    group.markets.push(one.symbol);
    groups.set(key, group);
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
  return all([costs, get(account.ownListing), agreed(get)], (tier, markets, most) => {
    const volume = tier.account?.volume.known ? tier.account.volume.value : null;
    const next = (tier.schedule.tiers ?? []).find((one) => volume !== null && (dec(one.fromVolume) ?? ZERO) > (dec(volume) ?? ZERO));
    const [now, waits] = [said(next?.perpetual.takerFeeBps), said(next?.perpetual.makerFeeBps)];
    const limit = dec(most);
    return {
      trading: ratesOf(markets, ours),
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
    return Promise.resolve(one && has(now) ? paper(one.id, yearFile(one, now.value.trades)) : NOT_YET);
  }
  if (!has(now)) return Promise.resolve(NOT_YET);
  const { rows, gaps: left } = now.value;
  return Promise.resolve(paper('activity', activityFile(activityOf(rows, of.activity, rows.length, left, Date.now()))));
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
  move: moveOn,
  people,
  name: call,
  results: resultsFor,
  days: (range, by = 'day') => daysFor(`${range} ${by}`),
  trades: everyTrade,
  untold: everyUntold,
  activity,
  statements,
  years,
  file,
  fees,
  ...sending,
});
