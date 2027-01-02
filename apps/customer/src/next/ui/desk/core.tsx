import { nearest, usd } from '../../base/cents.ts';
import { keptOnce, type Stored } from '../../base/kept';
import { clockTime, dayDate, numberFormatter, shownZone } from '../../base/shared.ts';
import { useRef, useLayoutEffect, useState, createContext, useContext, useSyncExternalStore, useMemo, type ReactNode } from 'react';
import { NOT_YET } from '../../base/known';
import { useLive, useNow } from '../../base/use-live';
import { aged } from './protection';
import { isWaking, onAwake } from './waking';
import { price as stepped, age, money, percent, short } from '../../base/format';
import { add, cmp, sub } from '../../base/dec';
import { noBetter, noLess } from '../../base/dollars';
export { useNow };
import type { Account, Draft, Known, Live, Looking, Market, MarketId, Plug, Order, Position, Dec, Who } from '../../plug';
import type { CopyNow } from '../../plug/copy';
import type { Wallets } from '../../plug/person';

export type Page = import('../../base/house').Room;
export type Popup =
  | { share: Position }
  | { trade: string }
  | 'keyGuide'
  | 'lists'
  | 'real'
  | 'signIn'
  | 'search'
  | 'settings'
  | 'risk'
  | 'leave'
  | 'keys'
  | 'flow'
  | 'watch'
  | 'account'
  | 'oneClick'
  | 'slippage'
  | 'checklist'
  | { edit: Position | Order; stop?: Dec }
  | { margin: Position }
  | { morning: import('../columns/morning').MorningOpen }
  | { receipt: import('./after/receipt').Kept }
  | { sent: import('../sent/sent').Sent }
  /** An order that stayed here because a file didn't come. `back`: the page has loaded again since. */
  | { goOn: Draft; back: boolean }
  /** A price of another market than the ticket's. `from`: the ticket's market when it was pressed. */
  | { pressed: { price: Dec; market: MarketId; side?: 'long' | 'short' | undefined; breaks?: boolean | undefined }; from: MarketId };
export type Intent = {
  /** A shortcut addressed to an existing ticket stays there if another tab opens later. */
  ticket?: string;
  /** Keep the keyboard in the field that chose the ticket. */
  stay?: boolean;
  action: string;
  market: string;
  /** The next digit is how much: the cursor goes to Size. */
  size?: true;
  example?: { amount: Dec; unit: 'base' | 'quote'; leverage: Dec; stop: Dec; side: 'long' | 'short' };
};
export type Place = { page: Page; market: MarketId };
export type Workspace = 'Trading' | 'Chart focus' | 'Two charts';
export type DeskOptions = { volume: boolean; rail: boolean; levels: boolean };
export const Engine = createContext<Plug>(null!);
export const usePlug = () => useContext(Engine);
export type DeskEventState = {
  /** `stay`: its ticket was chosen by a press into a field, which keeps the keyboard. */
  /** `breaks`: the price of a stop entry, and no limit. */
  limit: {
    price: Dec;
    market: MarketId;
    seat?: string;
    review?: boolean;
    side?: 'long' | 'short' | undefined;
    breaks?: boolean | undefined;
    stay?: boolean;
  } | null;
  accepted: Draft | null;
  /** What the open review asks about. */
  asking?: Draft | null;
  instruction: Intent | null;
  /** The unsent orders of this desk. Absent where a ticket stands alone. */
  drafts?: import('./drafts').Drafts;
};
export const DeskEvents = createContext<DeskEventState | null>(null);
/** What was asked, what was compared in it, the market that was chosen and the one before. */
export interface Compared {
  words: string;
  names: string;
  market: MarketId;
  before: MarketId;
}
export const Shell = createContext<
  Place &
    DeskEventState & {
      connected: boolean;
      /** `good`: it goes away by itself. */
      tell(words: string, good?: boolean, hint?: 'ticket' | 'scan'): void;
      go(page: Page, market?: MarketId, part?: string): void;
      /** Signs out. Absent for a visitor, and where the page can't. */
      out?: (() => void) | undefined;
      popup(p: Popup | null, text?: string): void;
      review(d: Draft, hold?: import('./parts/RowExit').RowHold): void;
      workspace: Workspace;
      layout(w: Workspace): void;
      settings: DeskOptions;
      setSettings(opt: DeskOptions): void;
      at(price: Dec, market: MarketId, side?: 'long' | 'short', breaks?: boolean): void;
      prepare(intent: Intent): void;
      /** The market on screen was chosen from a comparison, which one press brings back. */
      compared?: Compared | null;
      /** Opens one of the two that were compared. */
      choose?(from: Omit<Compared, 'market' | 'before'>, market: MarketId): void;
      /** Back to the comparison, and to the market that stood here before it. */
      recompare?(): void;
    }
>(null!);
export const useShell = () => useContext(Shell);
/** Volatile ticket/review events kept out of Shell so clicking a book price or opening Review doesn't re-render every Desk panel. Falls back to Shell in standalone tests. */
export const useDeskEvents = (seat?: string): DeskEventState => {
  const events = useContext(DeskEvents);
  const shell = useContext(Shell);
  const state = events ?? shell;
  // The price and the focus it brings belong to the same ticket, even after changing tabs.
  return seat !== undefined && state.limit?.seat !== undefined && state.limit.seat !== seat ? { ...state, limit: null } : state;
};
function network(wake: () => void) {
  window.addEventListener('online', wake);
  window.addEventListener('offline', wake);
  return () => {
    window.removeEventListener('online', wake);
    window.removeEventListener('offline', wake);
  };
}
export const useOnline = () =>
  useSyncExternalStore(
    network,
    () => navigator.onLine,
    () => true,
  );
// A room kept by React Activity runs its layout effects again when it becomes visible.
// One deadline per visit. No clock per symbol and no change to live reads, tickets or reviews.
// Each panel asks it only for what changes its own picture, so opening the desk again draws nobody a second time who has an answer already.
interface Opens {
  read(): boolean;
  watch(f: () => void): () => void;
  begin(): () => void;
}
function openingOf(): Opens {
  const all = new Set<() => void>();
  let on = true;
  const tell = (): void => all.forEach((f) => f());
  const turn = (to: boolean): void => {
    if (on === to) return;
    on = to;
    tell();
  };
  return {
    read: () => on && navigator.onLine,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    begin: () => {
      turn(true);
      const timer = setTimeout(() => turn(false), 2000),
        off = network(tell);
      return () => {
        clearTimeout(timer);
        off();
      };
    },
  };
}
const STANDS: Opens = { read: () => false, watch: () => () => {}, begin: () => () => {} };
const Opening = createContext(STANDS);
export function DeskEntrance({ children }: { children: ReactNode }) {
  const [opens] = useState(openingOf);
  useLayoutEffect(() => opens.begin(), [opens]);
  return <Opening.Provider value={opens}>{children}</Opening.Provider>;
}
const always = (): boolean => true;
/** `asks`: whether it makes a difference here. Who says false isn't drawn again when it begins or ends. */
export const useOpening = (asks: () => boolean = always): boolean => {
  const opens = useContext(Opening),
    read = () => asks() && opens.read();
  return useSyncExternalStore(opens.watch, read, read);
};

const WAITING = { is: 'loading' } as const;
/** Keep the place empty instead of showing a stale figure without its age.
 * Once a panel has answered, a loss of freshness is visible immediately. */
export function useDisplay<T>(read: Known<T>): Known<T> {
  const answered = useRef(false);
  const waits = useOpening(() => read.is === 'old' && !answered.current);
  useLayoutEffect(
    () => () => {
      answered.current = false;
    },
    [],
  );
  useLayoutEffect(() => {
    if (read.is === 'known' || read.is === 'unknown') answered.current = true;
  }, [read.is]);
  return waits ? WAITING : read;
}

export function useFeed<T>(source: Live<T>) {
  return useLive(source);
}
export const val = <T,>(state: Known<T>) => (state.is === 'known' || state.is === 'old' ? state.value : undefined);
const marketIndex = new WeakMap<readonly Market[], Map<string, Market>>();
function marketsById(list: readonly Market[]): Map<string, Market> {
  let map = marketIndex.get(list);
  if (!map) {
    map = new Map(list.map((m) => [m.id, m]));
    marketIndex.set(list, map);
  }
  return map;
}
export function useMarket(id: MarketId) {
  const p = usePlug();
  const list = val(useFeed(p.markets));
  return list ? marketsById(list).get(id) : undefined;
}
export function useQuote(id: MarketId) {
  const p = usePlug();
  return useFeed(useMemo(() => p.quote(id), [p, id]));
}
export function usePosition(id: MarketId) {
  const feed = useFeed(usePlug().positions),
    pos = val(feed)?.find((x) => x.market === id),
    quiet = useWaking();
  return pos && feed.is === 'old' && !quiet ? aged(pos) : pos;
}
/**
 * What stood here at the last visit (`plug.seen`), for as long as the newest hasn't been read, with `from`, the words for its time, which always
 * stand beside it. Only for what is drawn: a ticket and a review take the newest itself, and what can be used for a new trade never comes from here.
 * Null once the newest is there, and on a public account, where one's own figures have no place.
 */
export function useLast<T>(now: Known<T>, seen: Live<T> | undefined): { readonly value: T; readonly from: string } | null {
  const own = usePlug().mode !== 'watching',
    was = useFeed<T>(own && seen ? seen : NOT_YET);
  if (val(now) !== undefined || (was.is !== 'known' && was.is !== 'old')) return null;
  return { value: was.value, from: 'As of ' + doneAt(was.at) };
}
export const base = (id: string) => id.split(':').pop()!.split('-')[0]!;
/** "BTC-PERP", and "XYZ100" instead of the engine's "xyz:XYZ100-PERP". */
export const called = (id: string) => (id.includes(':') ? base(id) : id);
export const marketName = (m: Market) => m.name || m.base;
const NONE: Known<null> = { is: 'known', value: null, at: 0 };
export const NO_LIVE: Live<null> = { read: () => NONE, watch: () => () => {} };
const ACCOUNT_SCOPED = new Set(['receipt', 'one-click', 'one-click-phone']);

/**
 * Identity of the trading account currently in view (user, wallet, copy, or watched address).
 * Null while signed out / visitor (except in watching mode) or while the standing copy or watched account is not yet known.
 */
export function useAccountScope(active = true): string | null {
  const p = usePlug();
  const who = val(useFeed<Who | null>(active ? p.who : NO_LIVE));
  const copy = useFeed<CopyNow | null>(active && p.copy ? p.copy.now : NO_LIVE);
  const looking = val(useFeed<Looking | null>(active && p.looking ? p.looking : NO_LIVE));
  const wallets = val(useFeed<Wallets | null>(active && p.person?.wallets ? p.person.wallets : NO_LIVE));
  if (!active) return null;
  if (p.mode === 'watching') {
    if (!p.looking) return 'watching';
    return looking?.state === 'open' ? `watching:${looking.address.toLowerCase()}` : null;
  }
  if (!who || who.as === 'visitor') return null;
  const wallet = (wallets?.used ?? wallets?.made?.address ?? '').toLowerCase();
  let copyPart = 'own';
  if (p.copy) {
    if (copy.is !== 'known' && copy.is !== 'old') return null;
    const c = copy.value;
    const made = c && 'made' in c ? c.made : null;
    copyPart = made ? `copied:${made.copied}:${(made.address ?? '').toLowerCase()}` : 'own';
  }
  return `${p.mode}:${who.name ?? ''}:${wallet}:${copyPart}`;
}

/** Where a setting of the desk is kept: one for the whole page, whoever asks. */
export function useShelf<T>(key: string, fallback: T): Stored<T> {
  const p = usePlug(),
    initial = useRef(fallback);
  const scoped = ACCOUNT_SCOPED.has(key);
  const who = val(useFeed<Who | null>(scoped ? NO_LIVE : p.who));
  const scope = useAccountScope(scoped);
  const k = scoped
    ? scope === null
      ? null
      : 'desk:' + scope + ':' + key
    : 'desk:' + p.mode + ':' + (who?.name ?? who?.as ?? 'guest') + ':' + key;
  const keptKey = scoped ? (scope === null ? null : 'desk:' + key + ':' + scope) : 'desk:' + key;
  return useMemo<Stored<T>>(() => {
    if (keptKey === null || k === null) {
      const empty: Known<T> = { is: 'known', value: initial.current, at: 0 };
      return { read: () => empty, watch: () => () => {}, set: () => {} };
    }
    return p.kept ? keptOnce(p, keptKey, () => p.kept!(keptKey, initial.current)) : keptOnce(p, k, () => localSetting(k, initial.current));
  }, [p, k, keptKey]);
}
export function useStored<T>(key: string, fallback: T): [T, (value: T) => void] {
  const first = useRef(fallback).current,
    store = useShelf(key, first);
  return [val(useFeed(store)) ?? first, (next) => store.set(next)];
}
function localSetting<T>(k: string, initial: T): Stored<T> {
  let value = initial;
  try {
    value = JSON.parse(localStorage.getItem(k) ?? 'null') ?? value;
  } catch {
    /* storage can be disabled */
  }
  let snapshot: Known<T> = { is: 'known', value, at: Date.now() };
  const watchers = new Set<() => void>();
  return {
    read: () => snapshot,
    watch: (run: () => void) => {
      watchers.add(run);
      return () => {
        watchers.delete(run);
      };
    },
    set: (next: T) => {
      snapshot = { is: 'known', value: next, at: Date.now() };
      try {
        localStorage.setItem(k, JSON.stringify(next));
      } catch {}
      watchers.forEach((run) => run());
    },
  };
}
export const useWaking = () => useSyncExternalStore(onAwake, isWaking, isWaking);
/** `say` is the foot's: where the whole desk is old, it alone says so, and not every figure on it. */
export function Age({ at, say }: { at: number; say?: boolean }) {
  const all = useFeed(usePlug().markets),
    now = useNow();
  return !say && all.is === 'old' ? null : <span className="warn">{age(at, now)} old</span>;
}
export function State({ of: s }: { of: Known<unknown> }) {
  const online = useOnline(),
    opening = useOpening(() => s.is === 'loading');
  if (s.is === 'known') return null;
  if (opening)
    return (
      <span className="muted" aria-label="Loading">
        …
      </span>
    );
  if (s.is === 'old') return <Age at={s.at} />;
  return (
    <span className="muted" title={s.is === 'unknown' ? s.why : undefined}>
      {s.is === 'loading' ? (online ? 'Loading…' : 'Offline') : 'Unknown'}
    </span>
  );
}
export type Numeric = string | number | null | undefined;
// Match the rounded figure. A sub-cent gain or loss displays as a quiet $0.00.
export const tone = (v: Numeric, as: 'cash' | 'percent' = 'cash') => {
  if (v == null || Math.abs(+v) < (as === 'cash' ? 0.005 : 0.00005)) return '';
  return +v > 0 ? 'pos' : +v < 0 ? 'neg' : '';
};
export const sign = (v: Numeric) => (v != null && +v > 0 ? '+' : v != null && +v < 0 ? '−' : '');
const formats = new Map<string, Intl.NumberFormat>();
export function number(v: Numeric, max = 2, min = max) {
  if (v == null || !Number.isFinite(+v)) return 'Unknown';
  if (typeof v === 'string') {
    const places = Math.min(max, Math.max(min, v.split('.')[1]?.replace(/0+$/, '').length ?? 0));
    return money(v, { places });
  }
  const key = max + ',' + min;
  if (!formats.has(key)) formats.set(key, numberFormatter({ maximumFractionDigits: max, minimumFractionDigits: min }, 'en-US'));
  return formats.get(key)!.format(+v).replace('-', '−');
}
/** Five figures and never less than whole ones: as the exchange itself steps a price, for wherever no market is at hand. */
const fiveFigures = (v: Dec) => {
  const d = Math.max(0, 4 - Math.floor(Math.log10(Math.abs(+v) || 1)));
  return d ? '0.' + '1'.padStart(d, '0') : '1';
};
export const price = (v: Numeric, m?: Market) => {
  if (v == null) return 'Unknown';
  if (typeof v !== 'string') return number(v, 8, 0);
  return stepped(v, m ? m.priceStep(v) : fiveFigures(v));
};
export const units = (v: Numeric) => number(v, 8, 0);
export const cash = (v: Numeric, signed = false) =>
  v == null
    ? 'Unknown'
    : Math.abs(+v) < 0.005
      ? '$0.00'
      : typeof v === 'string'
        ? usd(v, { plus: signed })
        : (signed ? sign(v) : +v < 0 ? '−' : '') + '$' + number(Math.abs(+v));
/** What a trade would make, in the cents of the sentence above it. What it did make is `cash`. */
export const makes = (v: Dec | null | undefined) => cash(v && noBetter(v), true);
/** What somebody can use or take out, rounded down as on the forms: a cent that isn't there is never offered. */
export const gets = (v: Dec | null | undefined) => cash(v && noBetter(v));
/** What something would cost, in the cents of the sentence above it. */
export const costs = (v: Dec | null | undefined) => cash(v && noLess(v));
/** An amount as it is said, in cents, with the whole figure under it: a rounded one can be held against the exchange's own. */
export const Cash = ({ of, says = of }: { of: Numeric; says?: Numeric }) =>
  of == null ? <>{cash(of)}</> : <data value={of}>{cash(says)}</data>;
/**
 * What lies in trading: the same word and the same figure as on Home. `parts`: what of it stands behind futures and what buys coins, only where that
 * isn't all one sum. Every other figure of the account counts the part for futures.
 */
export function inTrading(a: Pick<Account, 'equity' | 'inTrading' | 'forCoins' | 'separateDollars' | 'together'>): {
  all: Dec | null;
  /** `cents`: as it is written, so that together they come to `all` as it is written. */
  parts: readonly { readonly name: string; readonly of: Dec; readonly cents: Dec }[];
} {
  const all = a.inTrading === undefined ? a.equity : a.inTrading;
  if (all === null || a.equity === null) return { all, parts: [] };
  const futures = a.together?.equity ?? add(a.equity, a.separateDollars ?? '0');
  const dollars = a.forCoins?.all ?? '0';
  if (cmp(all, futures) === 0 && cmp(dollars, '0') === 0) return { all, parts: [] };
  const parts = [
    ['For futures', futures],
    ['Dollars for coins', dollars],
    ['Coins', sub(sub(all, futures), dollars)],
  ] as const;
  // Rounded each for itself, they can miss the sum above them by a cent. So each is what the sum so far grows by in whole cents.
  let sum: Dec = '0';
  const told = parts.map(([name, of]) => {
    const before = nearest(sum);
    sum = add(sum, of);
    return { name, of, cents: sub(nearest(sum), before) };
  });
  return { all, parts: told.filter((one, i) => i === 0 || cmp(one.of, '0') !== 0) };
}
export const pct = (v: Numeric, digits = 2, signed = true) =>
  v == null
    ? 'Unknown'
    : typeof v === 'string'
      ? percent(v, { places: digits, plus: signed })
      : (signed ? sign(v) : +v < 0 ? '−' : '') + number(Math.abs(+v) * 100, digits) + '%';
export const compact = (v: Numeric) =>
  v == null
    ? 'Unknown'
    : typeof v === 'string'
      ? '$' + short(v)
      : +v >= 1e9
        ? '$' + number(+v / 1e9) + 'B'
        : +v >= 1e6
          ? '$' + number(+v / 1e6) + 'M'
          : +v >= 1e3
            ? '$' + number(+v / 1000) + 'K'
            : cash(v);
export const day = (at: number) => dayDate(at);
export const clock = (at: number) => clockTime(at);
export const time = (at: number) => clockTime(at, shownZone(), { seconds: true });
export const stamp = (at: number) => day(at) + ' ' + clock(at);
/** When something was done: what isn't from today says its day too, because a time alone reads like today. */
export const doneAt = (at: number, seconds = false) =>
  Date.now() - at >= 864e5 || day(at) !== day(Date.now()) ? stamp(at) : seconds ? time(at) : clock(at);
/** A panel is read again by itself, so it never asks anybody to do that. */
export const calmly = (why: string) =>
  why
    .replace(/^The service could not be reached\./, 'This can’t be read right now.')
    .replace(/(?:Please )?try again(?: in a (?:moment|minute)| when the connection returns)?\.$/i, 'We keep asking.');
export function Buffered({ of: s, children }: { of: Known<unknown>; children: ReactNode }) {
  // A whole panel has room for the reason, so it says what would fill it.
  return val(s) == null ? (
    <div className="pending">{s.is === 'unknown' && s.why ? <span className="muted">{calmly(s.why)}</span> : <State of={s} />}</div>
  ) : (
    <>
      {s.is === 'old' && <Age at={s.at} say />}
      {children}
    </>
  );
}
export { Icon, Pair, Tabs, Tick, Tool } from './look';

export function mostTraded(p: Plug) {
  const quotes = val(p.quotes.read()),
    markets = val(p.markets.read());
  const held = p.mode === 'watching' ? new Set(val(p.positions.read())?.map((r) => r.market)) : null;
  const sorted = markets
    ?.filter((m) => m.open && m.kind === 'perp' && m.group === 'crypto' && quotes?.[m.id]?.volume24h)
    .sort((a, b) => Number(quotes?.[b.id]?.volume24h) - Number(quotes?.[a.id]?.volume24h));
  return (held?.size ? sorted?.find((m) => held.has(m.id))?.id : null) ?? sorted?.[0]?.id ?? 'BTC-PERP';
}
