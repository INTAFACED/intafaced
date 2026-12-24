/**
 * `plug.reading`: what somebody's own account says, from the same lists and the same sums as every other screen. What stands open is looked at again
 * at every price and waits for nothing else. The past is worked out once for each new list, in small pieces so that the page never waits for it.
 */
import { sumOf, type Scaled } from '../../../data/decimal';
import { adds, coverOf, type HurtAccount } from '../../../features/trade/risk/hurt';
import type { Known, Live, MarketId, Trade } from '../../plug';
import type { CopiedPast, CopyNow } from '../../plug/copy';
import type { Reading } from '../../plug/reading';
import * as account from '../account';
import { whatIf } from '../act';
import { daysOf, everyDay } from '../markets/pasts';
import { holdings } from '../money';
import type { Row } from '../money/activity';
import { everyEnded } from '../money/rooms';
import { answer } from '../money/then';
import { stillOf, wholeAt } from '../orders/so-far';
import { derive, has, kept, live, LOADING, map, type Answer, type Store } from '../store';
import * as recent from '../trades';
import type { Ended, Untold } from '../trades-of';
import { bestOf, ordered, plain } from './choose';
import { factsOf } from './facts';
import { BOOKED_KINDS, ENOUGH, KINDS, LATER_KINDS, type Booked, type Found, type Past } from './habits';
import { foundLately, lastTrade, type Weeks } from './lately';
import { foundOpen, type Open } from './open';
import * as say from './words';

/** What trades and funding came to, the same lines and the same sums as Activity shows. Null: what one of them cost isn't known in dollars. */
export function bookedOf(rows: readonly Row[]): Booked | null {
  const own = rows.filter((one) => one.group !== 'money');
  if (!own.length || own.some((one) => one.uncounted !== null)) return null;
  const by = new Map<MarketId, Scaled[]>();
  for (const one of own) if (one.market !== null) by.set(one.market, [...(by.get(one.market) ?? []), one.closed, one.paid, one.cost]);
  return {
    closed: sumOf(own.map((one) => one.closed)),
    funding: sumOf(own.map((one) => one.paid)),
    fees: -sumOf(own.map((one) => one.cost)),
    moving: -sumOf(rows.filter((one) => one.group === 'money').map((one) => one.cost)),
    by: new Map([...by].map(([market, sums]) => [market, sumOf(sums)])),
  };
}

// ---------------------------------------------------------------- the past, in small pieces

interface From {
  readonly whose: string;
  readonly ended: readonly Ended[];
  readonly untold: readonly Untold[];
  readonly rows: readonly Row[];
  /** The exchange lists no older fill than those that were read, though there were some. */
  readonly cut: boolean;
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
  const start = from.cut ? firstFill(from.rows) : null;
  const past: Past = { facts: factsOf(from.ended), booked: bookedOf(from.rows), since: start };
  const found: Found[] = [];
  let since = performance.now();
  // "your largest losses" isn't true of a list in which every tenth trade is missing
  const whole = from.untold.length * 10 <= from.ended.length;
  if (past.facts.length > 0)
    for (const kind of !whole ? BOOKED_KINDS : from.cut ? LATER_KINDS : KINDS) {
      if (performance.now() - since > PIECE_MS) {
        await pause();
        since = performance.now();
      }
      if (stop()) return null;
      const one = kind(past);
      if (one) found.push(one);
    }
  const weeks: Weeks = { facts: past.facts, untold: from.untold, rows: from.rows, from: from.cut ? (start ?? Infinity) : 0 };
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
const listed = kept((from: From): From => from);
/** What was traded before the account was copied from a public one. `loading`: nobody knows yet whether it is a copy. Null: nothing came along. */
export type Before = CopiedPast | 'loading' | null;
export function beforeOf(now: Known<CopyNow> | null): Before {
  if (now === null || now.is === 'unknown') return null;
  if (now.is === 'loading') return 'loading';
  return now.value.at === 'none' ? null : (now.value.made?.past ?? null);
}

// ---------------------------------------------------------------- what stands open

const openingIn = ({ orders, positions, markets }: HurtAccount): Open['opening'] =>
  [...new Set((orders ?? []).filter((one) => adds(one, positions)).map((one) => one.symbol))].flatMap((market) => {
    const mark = positions.some((one) => one.symbol === market) ? null : markets?.find((one) => one.symbol === market)?.mark;
    return mark?.known ? [{ market, mark: mark.value }] : [];
  });
const open = derive((get): Answer<Open & { readonly settling: boolean }> => {
  const orders = account.openOrders(get);
  // whether a trade has a stop comes first of all, so nothing is said before the orders have answered, or didn't
  if (!has(orders) && orders.missing === 'loading') return LOADING;
  const [risk, sums] = [account.atRisk(get), get(account.soFars)];
  const [coins, days] = [answer(get(holdings)), get(everyDay)];
  const fills = account.orNull(account.readFills(get));
  return map(answer(get(account.positions)), (trades) => ({
    trades,
    coins: has(coins) ? coins.value : null,
    opening: has(risk) ? openingIn(risk.value) : [],
    settling: !has(coins) && coins.missing === 'loading',
    whatIf: (prices) => whatIf(prices),
    weak(market) {
      const position = has(risk) ? risk.value.positions.find((one) => one.symbol === market) : undefined;
      if (!has(risk) || !position) return null;
      const { kind, not } = coverOf(position, risk.value, fills);
      return kind !== 'whole' && (not?.worth === 'late' || not?.worth === 'limit') ? { why: not.worth, price: not.price } : null;
    },
    atEntry(market) {
      const position = has(risk) ? risk.value.positions.find((one) => one.symbol === market) : undefined;
      const sum = position && 'value' in sums ? stillOf(sums.value.get(market), position) : null;
      const bps = account.leaveBps(get, market);
      return position && sum && bps !== null ? wholeAt(position, sum, position.entryPrice, bps) : null;
    },
    moves: (market) => (has(days) && days.value[market] ? daysOf(days.value[market]).moves : null),
  }));
});

const lastOf = kept(({ trades, untold, day: _day }: { trades: readonly Trade[]; untold: readonly Untold[]; day: string }) =>
  lastTrade(trades, untold, Date.now()),
);
const later = kept(({ made, day: _day }: { made: Made; day: string }) => {
  const { ended, untold } = made.from;
  const trades = ended.map((one) => one.trade);
  return { last: lastTrade(trades, untold, Date.now()), weeks: foundLately(made.weeks, Date.now()) };
});
/** How far the past was read. What was traded before a copy comes some seconds behind it, so until then the account isn't "without a trade". */
export function pastOf(now: Answer<Made>, before: Before): Reading['past'] {
  const none = { fills: 0, trades: 0, since: null };
  if (before === 'loading' || before?.state === 'coming') return { state: 'reading', ...none, words: '' };
  if (!has(now)) return now.missing === 'loading' ? { state: 'reading', ...none, words: '' } : { state: 'unread', ...none, words: now.why };
  const { rows } = now.value.from;
  const { length: trades } = now.value.weeks.facts;
  const [fills, since] = [rows.filter((one) => one.group === 'trades').length, firstFill(rows)];
  const reach = say.pastWords({ fills, since });
  if (before?.state === 'missing' && trades < ENOUGH) return { state: 'unread', fills, trades, since, words: before.words };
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
      const came = get(before);
      // what was traded before the copy may reach back less far than the account does
      const later = came !== null && came !== 'loading' && came.from !== null;
      return map(answer(get(everyEnded)), ({ ended, untold, rows, cut }) => listed({ whose, ended, untold, rows, cut: cut || later }));
    }),
  );
  return live(account.whose, (get) => {
    const made = get(past);
    const reach = pastOf(made, get(before));
    const [ended, untold] = [answer(get(recent.trades)), answer(get(recent.untold))];
    const day = new Date().toDateString();
    return map(get(open), (now) => {
      const whole = has(made) ? later({ made: made.value, day }) : null;
      // with nothing open: from the last days at once, and from the whole list where it ended or began before them
      const soon = has(ended) && has(untold) ? lastOf({ trades: ended.value, untold: untold.value, day }) : null;
      const last = now.trades.length === 0 ? (soon ?? whole?.last) : null;
      const parts = {
        open: foundOpen(now),
        lately: [...(last ? [last] : []), ...(whole?.weeks ?? [])],
        habits: has(made) ? made.value.habits : [],
      };
      const top = (now.trades.length === 0 ? parts.lately : parts.open)[0] ?? null;
      // whether a short stands on a coin of theirs decides what is said about it
      const waits = now.settling && !top?.urgent && now.trades.some((one) => one.side === 'short');
      return {
        first: waits ? null : top,
        all: [...parts.open, ...parts.lately, ...parts.habits.map(plain)],
        best: bestOf(parts, reach.state === 'reading'),
        past: reach,
      };
    });
  });
}
