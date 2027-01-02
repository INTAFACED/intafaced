/**
 * "Can I walk away?" as it runs: it looks once a second and whenever something new arrives, and keeps the last thirty nights up to date.
 * It keeps nothing in the browser.
 */
import type { PublicAccount, PublicCandle, PublicOrder } from '@intafaced/account-reader';
import type { Answer, Doubt, Nights, Reason } from './answer';
import { RUN_BY_OTHERS, SUB_ACCOUNTS, factsOf, type Facts, type Sight } from './facts';
import { badNightOf, bareTradesLine } from '../base/bare-trades';
import { judge, nextAt, type Judged } from './judge';
import { biggest, eachNight } from './nights';
import type { WorstDay } from './rows';
import { WORDS } from './say';
import { DAY, HOUR, abs, text, type Amount, type Dec, type MarketId, type Time } from './sums';

export type Reading = Omit<Sight, 'until' | 'known'>;
/** Why there is none. After the last two the one from before is no longer current, and nobody leaves on it. */
export type NoReading = 'reading' | 'no answer' | 'unreadable' | 'no connection' | 'reading again';
/** Where the account comes from. */
export interface Source {
  read(): Reading | NoReading;
  /** A first reading before all the books and permissions arrive. */
  pending?(): PublicAccount | null;
  /** Past prices by the hour, the oldest first. Asking is what fetches them. Null: still on their way. Empty: the exchange has none. */
  hours(id: MarketId): readonly PublicCandle[] | null;
  /** The worst day of a coin in the past year. Asking is what fetches it. Null: still on its way, or there is none. */
  worstDay?(id: MarketId): WorstDay | null;
  /** Something new came in. */
  onNews(ear: () => void): () => void;
}

export interface Order {
  id: string;
  market: MarketId;
  side: PublicOrder['side'];
  size: Dec;
  price: Dec;
  kind: PublicOrder['kind'];
  limit: boolean;
  canOpen: boolean;
  closesOnly: boolean;
}
export interface Pending {
  market: MarketId;
  side: 'long' | 'short';
  value: Dec;
}
export interface History {
  first: Time;
  last: Time;
  prices: readonly Dec[];
}

export interface Checked {
  positions: number;
  stops: number | null;
  opens: number;
  works: number;
  books: number;
  programs: number | null;
  managed: boolean;
}

function receipt(account: PublicAccount, f: Facts, j: Judged): { checked: Checked; orders: Order[] } {
  const { tradingKeys, role } = account.terms;
  const managed = role === 'vault' || role === 'sub-account';
  const positions = f.positions.length;
  const opens = new Set(j.opens.map(({ id }) => id));
  return {
    checked: {
      positions,
      stops: positions === j.answer.rows.length ? j.answer.covered : null,
      opens: opens.size,
      works: account.slicedOrders.length,
      books: positions - f.doubts.filter(({ id }) => id.startsWith('book:')).length,
      programs: managed ? null : (tradingKeys?.filter(({ untilMs }) => untilMs === null || untilMs > account.atMs).length ?? null),
      managed,
    },
    orders: account.orders.map(({ id, coin, side, size, price, kind, trigger, triggersLimit, closesOnly }) => ({
      id,
      market: coin,
      side,
      size: text(size),
      price: text(trigger ?? price),
      kind,
      limit: triggersLimit,
      canOpen: opens.has(id),
      closesOnly,
    })),
  };
}

/** Everything a screen shows. A part that didn't change stays the same object. */
export interface Shown {
  until: { clock: string; at: Time };
  /** Null: still reading. */
  answer: Answer | null;
  /** The oldest price and reading the answer stands on. */
  seen: Time | null;
  /** Null: past prices are still on their way. */
  nights: Nights | null;
  /** Null until the account has actually been read. */
  pending: readonly Pending[] | null;
  /** A market for reference only when the account is empty. */
  history: History | 'reading' | null;
  checked: Checked | null;
  orders: readonly Order[] | null;
}
export interface Night {
  read(): Shown;
  onChange(ear: () => void): () => void;
  /** "07:00", on the clock of this computer. False: that is no time of day. */
  comeBack(clock: string): boolean;
  /** The person knows the programs that may trade this account. */
  know(): void;
  close(): void;
}

/** The past year of every trade is asked for up to here. With more of them open the exchange's limit would keep somebody waiting for a minute. */
export const YEARS_AT_MOST = 8;

const BEAT = 1_000;
/** News comes in bursts, and one look is enough for each. */
const BURST = 100;
/** The nights are worked out again after a change, never while more than a twentieth of the time goes into them. */
const NIGHTS_AFTER = 400;
const NIGHTS_REST = 20;
/** Prices that move less than this change nothing one could see in thirty nights: one part in 250. */
const MOVED = 250n;

const plain = (_: string, x: unknown): unknown => (typeof x === 'bigint' ? String(x) : x instanceof Map ? [...x] : x);
const keyOf = (x: unknown): string => JSON.stringify(x, plain);
const same = <T>(was: T, now: T): T => (keyOf(was) === keyOf(now) ? was : now);

const NOTHING: Answer = {
  is: 'cant tell',
  words: WORDS.answer['cant tell'],
  line: '',
  why: [],
  doubts: [],
  rows: [],
  covered: 0,
  worth: { all: '0', bare: '0', hit: '0' },
  hold: '0',
  notes: [],
  seen: 0,
};
const CHECK = 'Look at it at the exchange.';
const LOST: Readonly<Record<Exclude<NoReading, 'reading'>, Pick<Reason<Doubt>, 'what' | 'words' | 'todo'>>> = {
  'no answer': { what: 'unread', words: 'The exchange doesn’t answer yet.', todo: CHECK },
  unreadable: { what: 'unread', words: 'I can’t make sense of this account now.', todo: CHECK },
  'no connection': { what: 'old', words: 'I lost the connection to the exchange.', todo: CHECK },
  'reading again': { what: 'old', words: 'I’m reading the positions and their orders again.', todo: null },
};
/** What was said before has no worth once the account can't be made out any more. Its rows may stay, as they were last seen. */
function lostOf(why: keyof typeof LOST, was: Answer = NOTHING): Answer {
  const { is, words } = NOTHING;
  const doubt: Reason<Doubt> = { id: `lost:${why}`, market: null, ...LOST[why] };
  return { ...was, is, words, line: doubt.words, why: [], doubts: [doubt] };
}

export function openNight(source: Source, clock: () => Time = Date.now): Night {
  const ears = new Set<() => void>();
  const known = new Set<string>();
  let backAt = '07:00';
  let sight: { f: Facts; j: Judged } | null = null;
  /** The last one that could be read. */
  let account: PublicAccount | null = null;
  let looked = -Infinity;
  let soon: ReturnType<typeof setTimeout> | undefined;
  let nightsSoon: ReturnType<typeof setTimeout> | undefined;
  let restUntil = 0;
  /** What the nights on the screen were worked out from. */
  let nightsOn: { key: string; marks: Map<string, Amount | null>; result?: Nights } | null = null;
  /** What is there to draw while the rest is still being read. */
  let partly: Nights | null = null;
  let slice: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let previousHours: readonly PublicCandle[] | null = null;
  /** What the amount of a bad night was worked out from when these trades were first shown. Another basis later would change it under somebody's eyes. */
  let basis: { of: string; years: boolean } | null = null;

  const until = (): Shown['until'] => ({ clock: backAt, at: nextAt(backAt, clock())! });
  let shown: Shown = {
    until: until(),
    answer: null,
    checked: null,
    orders: null,
    pending: null,
    history: null,
    seen: null,
    nights: null,
  };

  function show(next: Partial<Shown>): void {
    const was = shown;
    shown = { ...was, ...next };
    if ((Object.keys(next) as (keyof Shown)[]).some((key) => was[key] !== shown[key])) for (const ear of ears) ear();
  }

  const pastOfAll = (f: Facts): [MarketId, readonly PublicCandle[] | null][] => biggest(f).map((id) => [id, source.hours(id)]);
  /**
   * The stops the app offers, by the same rule: worked out for the next 24 hours, as "Am I safe?" does (`live/risk/walk.ts`), and not for the
   * time until somebody comes back. One trade has one stop, wherever somebody asks.
   */
  function stopsFor(f: Facts, { answer }: Judged): Parameters<typeof judge>[1] {
    const bare = answer.why.flatMap(({ what, market }) => (what === 'no stop' && market !== null ? [market] : []));
    const worst = bare.flatMap((id) => {
      const days = source.worstDay?.(id) ?? null;
      return days === null ? [] : [[id, days] as const];
    });
    const worstDay = worst.length > 0 ? Object.fromEntries(worst) : null;
    return { worstDay, first: judge({ ...f, until: f.now + DAY }, { worstDay }).repairs };
  }
  /** The worst day of each open trade, or null where 10% counts for all of them. */
  function yearsOf({ positions }: Facts): Record<MarketId, WorstDay | null> | null {
    const of = positions
      .map(({ market, dir }) => `${market} ${dir}`)
      .sort()
      .join();
    if (positions.length > YEARS_AT_MOST || (basis?.of === of && !basis.years)) return null;
    const years = positions.map(({ market }) => [market, source.worstDay?.(market) ?? null] as const);
    basis = { of, years: years.every(([, days]) => days !== null) };
    return basis.years ? Object.fromEntries(years) : null;
  }
  function judged(f: Facts): Judged {
    const years = yearsOf(f);
    // The amount stands beside the sentence, for all trades together. So the sentence itself only names those without a stop.
    const how: Parameters<typeof judge>[1] = {
      bare: (trades) => bareTradesLine(trades, 'own', true)?.words ?? null,
      badNight: (trades) => badNightOf(trades, years),
    };
    const j = judge(f, how);
    return j.answer.why.some(({ price }) => price != null) ? judge(f, { ...how, ...stopsFor(f, j) }) : j;
  }
  function see(): { f: Facts; j: Judged; account: PublicAccount } | NoReading {
    try {
      const reading = source.read();
      if (typeof reading === 'string') return reading;
      const f = factsOf({ ...reading, until: until().at, known });
      return { f, j: judged(f), account: reading.account };
    } catch {
      return 'unreadable'; // An account nobody foresaw must never keep an old yes on the screen.
    }
  }
  function look(): void {
    if (closed) return;
    clearTimeout(soon);
    soon = undefined;
    const now = clock();
    looked = now;
    const seen = see();
    sight = typeof seen === 'string' ? null : seen;
    const base = { until: same(shown.until, until()) };
    if (seen === 'no connection' || seen === 'reading again') {
      show({ ...base, answer: same(shown.answer, lostOf(seen, shown.answer ?? NOTHING)) });
      return;
    }
    if (typeof seen === 'string') {
      forgetNights();
      partly = null;
      const first = seen === 'reading' ? source.pending?.() : null;
      const pending =
        first?.places.flatMap(({ positions }) => positions.map(({ coin, side, value }) => ({ market: coin, side, value: text(value) }))) ??
        null;
      show({
        ...base,
        pending: same(shown.pending, pending),
        history: null,
        seen: null,
        checked: null,
        orders: null,
        nights: null,
        answer: seen === 'reading' ? null : same(shown.answer, lostOf(seen)),
      });
      return;
    }
    const current = sight!;
    account = seen.account;
    if (nightsOn !== null && changed(current)) forgetNights();
    const { answer } = current.j;
    const { checked, orders } = receipt(seen.account, current.f, current.j);
    const { seen: _was, ...was } = shown.answer ?? NOTHING;
    const { seen: _now, ...next } = answer;
    const oldRows = new Map(shown.answer?.rows.map((row) => [row.market, row]));
    const rows = answer.rows.map((row) => same(oldRows.get(row.market), row) ?? row);
    show({
      ...base,
      pending: null,
      history: answer.is === 'empty' ? reference(now) : null,
      seen: answer.seen,
      checked: same(shown.checked, checked),
      orders: same(shown.orders, orders),
      nights: nightsOn?.result ?? partly,
      answer: shown.answer !== null && keyOf(was) === keyOf(next) ? shown.answer : { ...answer, rows },
    });
    if (nightsOn === null && current.f.money && !current.f.blind && current.f.positions.length > 0)
      nightsSoon ??= setTimeout(lookAtNights, Math.max(NIGHTS_AFTER, restUntil - performance.now()));
  }

  function reference(now: Time): Shown['history'] {
    const bars = source.hours('BTC');
    if (bars === null) return 'reading';
    const was = shown.history;
    if (bars === previousHours && was !== null && was !== 'reading' && was.last + HOUR > now) return was;
    previousHours = bars;
    const complete = bars.filter((c) => c.openMs + HOUR <= now && c.openMs >= now - 30 * 24 * HOUR);
    if (complete.length < 2) return null;
    return { first: complete[0]!.openMs, last: complete.at(-1)!.openMs + HOUR, prices: complete.map((c) => text(c.close)) };
  }
  function news(): void {
    const now = clock();
    const since = now - looked;
    // A hidden tab may hold back whatever waits for a clock.
    if (since >= BURST || since < 0) look();
    else soon ??= setTimeout(look, BURST - since);
  }

  function forgetNights(): void {
    clearTimeout(nightsSoon);
    clearTimeout(slice);
    nightsSoon = undefined;
    nightsOn = null;
  }

  function inputs(f: Facts) {
    const candles = new Map(pastOfAll(f).flatMap(([id, list]) => (list === null ? [] : [[id, list] as const])));
    const prices = new Map(f.positions.map(({ market }) => [market, f.look.mark(market)]));
    /** The money behind them moves like the prices: a little changes nothing, and a deposit does. */
    const moving = new Map<string, Amount | null>([...prices, ...f.places.map(({ cash }, i): [string, Amount] => [`money ${i}`, cash])]);
    const key = keyOf([
      Math.floor(f.now / HOUR),
      f.until,
      f.positions.map(({ market, dir, size, shared, exits }) => [market, dir, size, shared, exits]),
      f.places.map(({ pos }) => pos.map(({ cost, iso }) => [cost, iso])),
      [...candles].map(([id, list]) => [id, list.length, list.at(-1)?.openMs]),
    ]);
    return { candles, prices, moving, key };
  }
  function changed(current: { f: Facts; j: Judged }): boolean {
    if (!current.f.money || current.f.blind || nightsOn === null) return true;
    const { key, moving } = inputs(current.f);
    const before = nightsOn.marks;
    if (key !== nightsOn.key) {
      // A new horizon, account or set of candles shouldn't wait behind a price refresh.
      restUntil = 0;
      return true;
    }
    return [...moving].some(([id, now]) => {
      const was = before.get(id) ?? null;
      return now === null || was === null ? now !== was : abs(now - was) * MOVED > abs(was);
    });
  }
  function lookAtNights(): void {
    nightsSoon = undefined;
    if (closed || sight === null || !sight.f.money || sight.f.blind) return;
    const { f } = sight;
    const { key, prices, moving, candles } = inputs(f);
    const mine = { key, marks: moving };
    nightsOn = mine;
    // A live look reads maps that change between two turns. All thirty nights need the same prices.
    const rules = new Map(f.positions.map(({ market }) => [market, f.look.market(market)]));
    const live = new Map(f.positions.map(({ market }) => [market, f.look.live(market)]));
    const frozen = {
      now: f.now,
      market: (id: MarketId) => rules.get(id) ?? null,
      live: (id: MarketId) => live.get(id) ?? null,
      mark: (id: MarketId) => prices.get(id) ?? null,
    };
    const run = eachNight({ ...f, look: frozen }, candles);
    let spent = 0;
    const more = (): void => {
      if (closed || mine !== nightsOn) return;
      const began = performance.now();
      let step = run.next();
      while (!step.done && performance.now() - began < 8) step = run.next();
      spent += performance.now() - began;
      if (!step.done) {
        slice = setTimeout(more, 0);
        return;
      }
      // Also when the prices ran away meanwhile: a wild market must not keep it at work all the time. A new account doesn't wait.
      restUntil = performance.now() + spent * NIGHTS_REST;
      if (sight === null || changed(sight)) {
        forgetNights();
        look();
        return;
      }
      nightsOn.result = step.value;
      partly = step.value.reading.length > 0 ? step.value : null;
      look();
    };
    more();
  }

  const beat = setInterval(look, BEAT);
  const off = source.onNews(news);
  look();

  return {
    read: () => shown,
    onChange(ear) {
      ears.add(ear);
      return () => ears.delete(ear);
    },
    comeBack(typed) {
      if (nextAt(typed, clock()) === null) return false;
      backAt = typed.trim().padStart(5, '0');
      look();
      return true;
    },
    know() {
      if (account === null) return;
      for (const { id } of account.terms.tradingKeys ?? []) known.add(id);
      known.add(RUN_BY_OTHERS);
      known.add(SUB_ACCOUNTS);
      look();
    },
    close() {
      closed = true;
      clearInterval(beat);
      clearTimeout(soon);
      forgetNights();
      off();
      ears.clear();
    },
  };
}
