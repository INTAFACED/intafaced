/** The few pieces every page is made of: a head, a section, a row, a field, a button. All stand on the same lines, 25 px apart. */
import { dayOf, type DayMove } from '../../base/day.ts';
import { DaySpan, NyMark } from '../../base/day-words.tsx';
import { SHUT, SignPath } from './sign.tsx';
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { abs, cmp, isDec, places, round, sign, toPixel } from '../../base/dec.ts';
import { noLess, usd } from '../../base/cents.ts';
import { useBoxAhead, type Box } from '../../base/boxes-ahead.tsx';
import { farTold, stopEntry, waitingSize } from '../../base/distance.ts';
import { rateOf } from '../../base/aside.ts';
import { freeAt, freeIn, modeIn } from '../../base/free-in.ts';
import { dollars } from '../../base/dollars.ts';
import { LOOK_FROM_HOME, LOOK_ON_DESK } from '../../base/where-orders.ts';
import * as f from '../../base/format.ts';
import type { ProductProps } from '../../base/house.ts';
import { coinsWithStops, heldIn, positionsWithExits, type Held } from '../../base/held.ts';
import { someRead, type SomeRead } from '../../base/known.ts';
import { useLive, useNow, usePart } from '../../base/use-live.ts';
import type {
  Account,
  Order,
  Owned,
  Dec,
  Draft,
  Holding,
  Known,
  Live,
  Market,
  MarketId,
  Plug,
  Position,
  Problem,
  Quote,
  Setting,
} from '../../plug.ts';
import type { Gap } from '../../plug/money.ts';
import type { Asset } from '../../plug/markets.ts';
import type { State } from '../../base/command/index.ts';
import { Coin } from '../app/coin.tsx';
import type { Times } from './times.tsx';
import { unsureIn, withoutDoubt } from '../../base/command/numbers.ts';
import { plainly, useNumber } from './number.ts';
import { known, type Need, type Page } from './trail.ts';
import { pressedEnter, useMeant } from './meant.ts';
import { ENTER } from '../../base/keys.ts';

/** Pages that do something. Walking over a line never opens one; going there puts the keys in its first field. */
export const ACTS: ReadonlySet<string> = new Set([
  'people',
  'swap',
  'trade',
  'exit',
  'margin',
  'alert',
  'send',
  'shift',
  'sure',
  'suremoney',
  'suresell',
  'surewallet',
  'order',
]);
export interface Col {
  lane: string;
  at: number;
  pick: string | null;
  span: 1 | 2;
  /** Rows of 25 px under the head. */ rows: number;
  /** The page beside this one, when it was opened from here. */ next: Page | null;
  /** The page this one was opened from. */ from: Page['k'] | null;
}
export interface House {
  plug: Plug;
  open(lane: string, at: number, id: string, page: Page | null, walk?: boolean): void;
  desk(market?: MarketId): void;
  home?(): void;
  /** A room of another product, and the way out. Absent where the product stands alone. */
  leave?: ProductProps['leave'];
  out?: ProductProps['out'];
  /** The house has this place in another product. */
  elsewhere?: ProductProps['elsewhere'];
  /** The address of a place, for what the browser loads next once the sign-in here has ended. */
  href?: ProductProps['href'];
  /** What the line at the top found. */
  finds: { use(): State; pick(at: number): void; say(text: string): void };
  /** The one line through time and prices. A house without it always shows now. */
  times?: Times;
}
export const HouseIs = createContext<House>(null as never);
export const ColIs = createContext<Col>({ lane: 'home', at: 0, pick: null, span: 1, rows: 40, next: null, from: null });
export const usePlug = (): Plug => useContext(HouseIs).plug;
/** For drawing only: the sum and what is owned, from the last visit until the newest are there. A form, a review or a sentence takes them from the plug. */
export const seenOf = (plug: Plug): Pick<Plug, 'account' | 'holdings'> => plug.seen ?? plug;
export const useCol = (): Col => useContext(ColIs);
/** Opens a page beside this one. */
export function useOpen(): (id: string, page: Page | null, walk?: boolean) => void {
  const h = useContext(HouseIs),
    c = useContext(ColIs);
  return (id, page, walk) => h.open(c.lane, c.at, id, page, walk);
}
export const NEVER: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/**
 * What a new trade in this market may use, at the leverage it is about to set. Only where one of the two decides that is the setting there asked for.
 * Undefined: still being read.
 */
export function useFreeIn(
  account: Account | null,
  market: Market | null | undefined,
  open: Pick<Setting, 'marginMode'> | null | undefined,
  leverage: Dec,
  side: Position['side'],
  chosen?: Setting['marginMode'] | null,
): Dec | null | undefined {
  const plug = usePlug(),
    sure = modeIn(market, open?.marginMode, chosen),
    orders = useLive(plug.orders),
    // An open trade keeps the leverage it has.
    waits = !open && !!market && (known(orders) ?? []).some((one) => one.market === market.id),
    asked = market && ((account?.freeIsolated !== undefined && !sure) || waits) ? plug.setting?.(market.id) : undefined,
    set = useLive<Setting>(asked ?? NEVER);
  if (!account || !market || (asked && set.is === 'loading') || (!open && orders.is === 'loading')) return undefined;
  const now = known(set),
    free = freeIn(account, market.id, sure ?? now?.marginMode ?? null, side);
  if (open || (!waits && known(orders))) return free;
  return freeAt(free, market.id, {
    orders: known(orders),
    set: now?.leverage ?? null,
    picked: leverage,
    side,
    adds: plug.mode === 'practice',
    rate: rateOf(account, { market: market.id }),
  });
}
export const useKnown = <T,>(live: Live<T> | undefined): T | null => known(useLive<T>(live ?? NEVER));
/** Whether something of theirs still lies in Spending. New dollars lie in their own wallet, a card's too once they have come over. Null: nobody knows yet. */
export function useKeepsSpending(): boolean | null {
  return useKnown(usePlug().money?.places)?.some((one) => one.where === 'spending') ?? null;
}
export const useSomeRead = <T,>(live: Live<readonly T[]> | undefined): SomeRead<T> => someRead(useLive<readonly T[]>(live ?? NEVER));
/** `free` is what a share of a sale is a share of, `all` what lies there. Null: not known, and then no share is offered. */
export interface SaleBalance {
  free: Dec | null;
  all: Dec | null;
  words: string;
}
/** Only a fresh trading balance can say how much there is to sell. A wallet or an incoming transfer cannot fill that gap. */
export function useSaleBalance(plug: Plug, asset: string | undefined): SaleBalance {
  const holdings = useLive(plug.holdings),
    source = plug.money?.gaps,
    gaps = useLive<readonly Gap[]>(source ?? NEVER);
  return saleBalance(holdings, source && gaps, asset);
}
export function saleBalance(
  holdings: Known<readonly Holding[]>,
  gaps: Known<readonly Gap[]> | undefined,
  asset: string | undefined,
): SaleBalance {
  const unread = (words: string): SaleBalance => ({ free: null, all: null, words });
  if (!asset || holdings.is === 'loading' || gaps?.is === 'loading') return unread('Reading your balance');
  if (holdings.is === 'old' || gaps?.is === 'old') return unread('Waiting for a fresh balance');
  if (holdings.is !== 'known' || (gaps && (gaps.is !== 'known' || gaps.value.some((g) => g.id === 'trading'))))
    return unread('Balance unavailable');
  const mine = holdings.value.find((h) => h.asset === asset && h.where === 'trading' && !h.aside && !h.onItsWay),
    amount = mine?.amount ?? '0',
    free = mine ? (mine.free ?? null) : '0';
  if (free === null || cmp(free, amount) === 0) return { free, all: amount, words: `You have ${many(amount)} ${asset}` };
  return { free, all: amount, words: `You have ${many(amount)} ${asset}, ${many(free)} free to sell` };
}
/** What stands in this market and a stop or a target can end: a trade, or a coin that is owned. */
export function useHeld(market: MarketId): Held | null {
  const plug = usePlug();
  return heldIn(market, {
    positions: positionsWithExits(useLive(plug.positions)),
    owned: coinsWithStops(useLive<readonly Owned[]>(plug.owned ?? NEVER)),
  });
}
/** For whatever says something of a longer time than a week. An account that is only watched has no more than that week. */
export const everyTrade = (plug: Plug): Plug['trades'] => plug.money?.trades ?? plug.trades;
let shelfOf: { from: readonly Market[]; by: Map<string, Market> } | null = null;
export function marketsBy(plug: Plug): Map<string, Market> {
  const list = known(plug.markets.read()) ?? [];
  if (shelfOf?.from !== list) shelfOf = { from: list, by: new Map(list.map((m) => [m.id, m])) };
  return shelfOf.by;
}
export function useMarket(id: MarketId | null | undefined): Market | null {
  const plug = usePlug();
  useLive(plug.markets);
  return id ? (marketsBy(plug).get(id) ?? null) : null;
}
/** The market an order is about. One that is changed says only which order it is, and what that one is about stands with the orders that wait. */
export const draftMarket = (plug: Plug, draft: Draft): MarketId | null =>
  draft.do === 'change order'
    ? (known(plug.orders.read())?.find((o) => o.id === draft.orderId)?.market ?? null)
    : 'market' in draft && draft.market
      ? draft.market
      : null;
/** The same for a page that stays while the order is replaced: then the old one is gone, and its prices are still those of its market. */
export function useDraftMarket(draft: Draft): MarketId | null {
  const plug = usePlug(),
    [was, keep] = useState<MarketId | null>(null);
  useKnown(draft.do === 'change order' ? plug.orders : undefined);
  const now = draftMarket(plug, draft);
  if (now && now !== was) keep(now);
  return now ?? was;
}
export const useAsset = (id: string): Asset | null => useKnown(usePlug().daily?.asset(id));

// ---- how a figure looks
/** What is only shown may come out of a sum made with floats, with more digits than an amount has, or as "1e-7". That must never stop a page. Nothing that is sent goes through here. */
const seen = (a: Dec | null | undefined): Dec | null => {
  if (a === null || a === undefined || isDec(a)) return a ?? null;
  const n = Number(a);
  return Number.isFinite(n) ? n.toFixed(12) : null;
};
export const tone = (of: Dec | null | undefined, places = 2): string => {
  const a = seen(of || null);
  if (!a) return '';
  const s = sign(round(a, places, 'half-up'));
  return s > 0 ? 'up' : s < 0 ? 'down' : '';
};
export function cash(of: Dec | null | undefined, plus = false, places = 2): string {
  const a = seen(of);
  if (a === null) return '–';
  return usd(a, { plus, places });
}
/** Whole dollars, to the nearest one: with the cents cut off, a trade of $3,599.89 on the desk was $3,599 on Home. */
export const whole = (of: Dec | null | undefined, plus = false): string => cash(of, plus, 0);
/** The same of money that somebody can use: rounded down, because a dollar too many would be one that isn't there. */
export const usable = (of: Dec): string => whole(round(of, 0, 'floor'));
/** A gain or a loss in whole dollars from a hundred on. Below it the cents count. */
export const rough = (d: Dec): string => (Math.abs(Number(d)) >= 100 ? whole(d, true) : cash(d, true));
/** What stands under a need: what it costs and in what case, or that nobody knows. Money that waits costs nothing. */
export const costOf = (n: Need): string =>
  n.cost
    ? `${cash(noLess(n.cost))}${n.when ? ` ${n.when}` : ''}`
    : (n.says ?? (n.market ? 'What that can cost isn’t known right now' : 'It stays where it is until then'));
/** Up to this many figures an amount always stands whole, however little room its list asked for: a trade of 0.00998 BTC never reads 0.0099. */
const WHOLE = 8;
/** An amount of a coin. A longer one keeps about `most` figures and ends in "…", so that what is left of it is never read as the amount. */
export function many(of: Dec, most = 6): string {
  const a = seen(of);
  if (a === null) return '–';
  const [w = '0', d = ''] = abs(a).split('.'),
    whole = `${sign(a) < 0 ? '−' : ''}${w.replace(/\B(?=(\d{3})+$)/g, ',')}`,
    before = w === '0' ? 0 : w.length;
  if (!d || before + d.length <= Math.max(most, WHOLE)) return d ? `${whole}.${d}` : whole;
  // a tiny amount keeps its first two digits: it is never shown as none. One decimal always stays, or "…" would read as more thousands.
  const keep = Math.max(1, most - before, before ? 0 : d.search(/[1-9]/) + 2);
  return keep < d.length ? `${whole}.${d.slice(0, keep)}…` : `${whole}.${d}`;
}
/** A waiting order on a chart, in a list or in the answer to a question. */
export const waitingOrder = (o: Order): string =>
  `${stopEntry(o) ? `Stop entry, ${o.side}` : o.side === 'buy' ? 'Buy' : 'Sell'} ${many(waitingSize(o))}`;
/** "+0.05 ETH": what moved where that was a coin and no dollars. Null: the line is about dollars. */
export const inCoin = ({ coin, asset }: { coin?: Dec | undefined; asset: string }): string | null =>
  coin ? `${coin.startsWith('-') ? '' : '+'}${many(coin, 5)} ${asset}` : null;
export const pct = (of: Dec | null | undefined, places = 2, plus = true): string => {
  const a = seen(of);
  return a === null ? '–' : f.percent(a, { places, plus });
};
export const priced = (m: Market | null, of: Dec | null | undefined): string => {
  const p = seen(of);
  return p === null || !m ? '–' : f.price(p, m.priceStep(p));
};
/** The same writing for a price that something waits at. One with more digits than the market's step keeps them all, so it is never another price. */
export const waitsAt = (m: Market, of: Dec): string => {
  const p = seen(of);
  if (p === null) return '–';
  const step = m.priceStep(p);
  return f.price(p, places(p) > places(step) ? p : step);
};
/** `unread`: what stands there until the market is read. */
export function WaitsAt({ market, at, unread = at }: { market: MarketId; at: Dec; unread?: string }): JSX.Element {
  const m = useMarket(market);
  return <>{m ? waitsAt(m, at) : unread}</>;
}
export { day, exactHour, hour, when } from '../../base/locale.ts';
export const long = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};

/** A list reads its prices from the one line that brings all of them. Only `live`, the coin a page is about, has a line of its own. */
const quoteOf = <P extends string | number | null>(
  id: MarketId,
  live: boolean | undefined,
  part: (q: Quote) => P,
): P | null | undefined => {
  const plug = usePlug(),
    k = usePart<Quote | Readonly<Record<string, Quote>>, P | null>((live ? plug.quote(id) : plug.quotes) as never, (x) => {
      const q = live ? (x as Quote) : (x as Readonly<Record<string, Quote>>)[id];
      return q ? part(q) : null;
    });
  return 'value' in k ? k.value : undefined;
};
export const Price = memo(function Price({ id, live }: { id: MarketId; live?: boolean }): JSX.Element {
  const p = quoteOf(id, live, (q) => q.mark),
    m = useMarket(id);
  return <span>{p ? priced(m, p) : p === undefined ? '…' : '–'}</span>;
});
/** Both parts of one reading, so that a figure never stands under the label of another. */
export function useDay(id: MarketId, live?: boolean): DayMove {
  const k = quoteOf(id, live, (q) => {
      const { move, closed } = dayOf(q);
      return `${move ?? ''}|${closed ?? ''}`;
    }),
    [move, closed] = (k ?? '|').split('|');
  return { move: move || null, closed: closed ? Number(closed) : null };
}
export const Moved = memo(function Moved({ id, live, hangs }: { id: MarketId; live?: boolean; hangs?: boolean }): JSX.Element {
  const { move, closed } = useDay(id, live);
  return (
    <span className={tone(move, 4)}>
      {move ? pct(move) : '–'}
      <NyMark closed={closed} hangs={hangs} />
    </span>
  );
});
/** The same where its label stands beside it: "+0.65% in 24h", and for a share "since NY close". */
export const MovedIn = memo(function MovedIn({ id, live, places }: { id: MarketId; live?: boolean; places?: number }): JSX.Element {
  const { move, closed } = useDay(id, live);
  return (
    <>
      <span className={tone(move, 4)}>{move ? pct(move, places) : '–'}</span> <DaySpan closed={closed} else="in 24h" />
    </>
  );
});
/** How far the price has to go until there. */
export const Away = memo(function Away({ id, to }: { id: MarketId; to: Dec }): JSX.Element {
  const m = useMarket(id),
    far = quoteOf(id, false, (q) => farTold(q.mark, to, m?.priceStep(to) ?? '0.01'));
  // a distance between two prices is no amount of theirs, so the eye leaves its dollars alone
  return <span data-open>{far ?? '–'}</span>;
});
/** The same with its direction, which no side and no kind of exit tells for certain: "6.1% below now". */
export const Off = memo(function Off({ id, to }: { id: MarketId; to: Dec }): JSX.Element {
  const m = useMarket(id),
    said = quoteOf(id, false, (q) => {
      const far = farTold(q.mark, to, m?.priceStep(to) ?? '0.01'),
        way = cmp(to, q.mark);
      return far && (way ? `${far} ${way < 0 ? 'below' : 'above'} now` : 'at the price now');
    });
  return <span data-open>{said ?? '–'}</span>;
});
/** What a price did since another moment. */
export const Since = memo(function Since({ id, from }: { id: MarketId; from: Dec }): JSX.Element {
  const c = quoteOf(id, false, (q) => (Number(from) ? Math.round((toPixel(q.mark) / Number(from) - 1) * 1e4) / 1e4 : null));
  return <span className={c ? (c > 0 ? 'up' : 'down') : ''}>{c === null || c === undefined ? '–' : pct(String(c))}</span>;
});
/** How long until then, never like a time on the clock: "in 3 min". */
export const leftWords = (ms: number): string =>
  ms <= 0 ? 'now' : ms < 60_000 ? `in ${Math.ceil(ms / 1000)} s` : ms < 3_600_000 ? `in ${Math.ceil(ms / 60_000)} min` : `in ${long(ms)}`;
export function Left({ to }: { to: number }): JSX.Element {
  return <span>{leftWords(to - useNow(1000))}</span>;
}

// ---- the pieces
export function Face({ of, share = false }: { of: string; share?: boolean }): JSX.Element {
  return (
    <i className="face">
      <Coin symbol={of} share={share} />
    </i>
  );
}
const PATHS: Record<string, string> & { line: string } = {
  dollar:
    'M8 2.5v11M11 5.2C10.4 4.2 9.300 3.800 8 3.800c-1.700 0-3 .8-3 2.100 0 2.900 6.100 1.300 6.100 4.200 0 1.300-1.400 2.100-3.100 2.100-1.500 0-2.700-.6-3.200-1.700',
  in: 'M8 2.500v8M4.800 7.500L8 10.700l3.200-3.200M3 13.500h10',
  out: 'M8 10.700v-8M4.800 5.700L8 2.500l3.200 3.200M3 13.500h10',
  between: 'M3 5.500h9.500M9.700 2.700l2.800 2.800-2.800 2.800M13 10.500H3.500M6.300 7.700l-2.800 2.800 2.800 2.800',
  clock: 'M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM8 5v3.200l2.200 1.300',
  bell: 'M4 11V7.500a4 4 0 0 1 8 0V11l1 1.200H3zM6.700 13.800h2.600',
  find: 'M7 2.800a4.200 4.200 0 1 0 0 8.400 4.200 4.200 0 0 0 0-8.400zM10.100 10.100l3.400 3.400',
  check: 'M3 8.500l3.300 3.300L13 5',
  warn: 'M8 2.800l5.800 10.200H2.200zM8 6.600v3M8 11.200v.2',
  go: 'M6 3.500L10.500 8 6 12.500',
  person: 'M8 2.800a2.600 2.600 0 1 0 0 5.200 2.600 2.600 0 0 0 0-5.200zM3 13.500c.4-2.600 2.300-4 5-4s4.600 1.400 5 4',
  people:
    'M6 3.200a2.300 2.300 0 1 0 0 4.600 2.300 2.300 0 0 0 0-4.600zM1.800 13c.3-2.300 1.900-3.500 4.200-3.500s3.900 1.200 4.200 3.500M10.300 3.500a2.200 2.200 0 0 1 0 4.100M11.800 9.800c1.400.4 2.200 1.500 2.400 3.200',
  link: 'M6.700 9.300a2.600 2.600 0 0 0 3.700 0l2.200-2.200a2.600 2.600 0 0 0-3.700-3.700l-.9.900M9.300 6.700a2.600 2.600 0 0 0-3.700 0L3.400 8.900a2.600 2.600 0 0 0 3.700 3.700l.9-.9',
  pin: 'M5.500 2.500h5l-.7 4 2.200 2.200H4l2.200-2.200zM8 8.700v5',
  shut: SHUT,
  wallet: 'M2.500 4.500h9.500v2M2.500 4.500v8h11v-6h-11M11 9.500h.2',
  chart: 'M2.500 11.500l3.500-4 2.500 2 5-6',
  line: 'M2.500 8h11',
  grows: 'M8 13.500V7.500M8 9.500C8 6.800 6.200 5 3 5c0 2.800 1.800 4.500 5 4.500zM8 7.500c0-3 1.900-5 5-5 0 3.200-1.900 5-5 5z',
  card: 'M2.500 4h11v8h-11zM2.500 7h11',
  shield: 'M8 2l5 1.800v3.700c0 3-2 5.200-5 6.500-3-1.300-5-3.500-5-6.500V3.800zM5.800 8l1.600 1.600 2.900-3',
  mic: 'M8 2.2a2.2 2.2 0 0 0-2.2 2.2v3.4a2.2 2.2 0 0 0 4.4 0V4.4A2.2 2.2 0 0 0 8 2.2zM4 7.8a4 4 0 0 0 8 0M8 11.8v2.2M6 14h4',
};
export function Sign({ of }: { of: keyof typeof PATHS | string }): JSX.Element {
  return <SignPath d={PATHS[of] ?? PATHS['line']} />;
}

interface RowProps {
  id: string;
  to?: Page | null;
  press?: () => void;
  face?: ReactNode;
  name: ReactNode;
  more?: ReactNode;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  tall?: boolean;
  warn?: boolean;
  off?: boolean;
  title?: string;
}
/** One line. Its three figures stand under the figures of every other line of the column. With `to` it opens beside; with `press` it does something. */
export function Row({ id, to, press, face, name, more, a, b, c, warn, off, title }: RowProps): JSX.Element {
  const col = useCol(),
    open = useOpen(),
    on = !!to && col.pick === id;
  const inside = (
    <>
      {face}
      <span className="name">
        {name}
        {more ? <small>{more}</small> : null}
      </span>
      {a !== undefined ? <span className="n a">{a}</span> : null}
      {b !== undefined ? <span className="n b">{b}</span> : null}
      {c !== undefined ? <span className="n c">{c}</span> : null}
    </>
  );
  const cls = `row${on ? ' on' : ''}${warn ? ' warn' : ''}${face ? '' : ' bare'}`;
  if (!to && !press)
    return (
      <div className={cls} title={title}>
        {inside}
      </div>
    );
  return (
    <button
      type="button"
      className={cls}
      data-row={to ? 'to' : 'press'}
      data-act={to && ACTS.has(to.k) ? '' : undefined}
      data-id={id}
      aria-current={on || undefined}
      disabled={off}
      title={title}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        if (to) open(id, to, ACTS.has(to.k));
        else press?.();
      }}
    >
      {inside}
    </button>
  );
}
/** A name and what it is, for facts that open nothing. */
export const Fact = ({
  name,
  children,
  a,
  b,
  c,
  title,
  open,
}: {
  name: ReactNode;
  children?: ReactNode;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  title?: string;
  /** It is the market's and nobody's own, so it can be read while amounts are hidden. */
  open?: boolean;
}): JSX.Element => (
  <div className="row bare fact" title={title} data-open={open || undefined}>
    <span className="name">{name}</span>
    {children !== undefined ? <span className="n wide">{children}</span> : null}
    {a !== undefined ? <span className="n a">{a}</span> : null}
    {b !== undefined ? <span className="n b">{b}</span> : null}
    {c !== undefined ? <span className="n c">{c}</span> : null}
  </div>
);
/** What a group of lines is, and what their figures are. */
export function Part({
  name,
  id,
  to,
  a,
  b,
  c,
  tone: t,
  whole,
}: {
  name: ReactNode;
  id?: string;
  to?: Page;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  tone?: 'warn' | 'good';
  /** Its name is a sentence: it goes on in a second line and is never cut. */ whole?: boolean;
}): JSX.Element {
  const col = useCol(),
    open = useOpen(),
    on = !!id && col.pick === id;
  const inside = (
    <>
      <span className={`name ${t ?? ''}`}>
        {name}
        {to ? <Sign of="go" /> : null}
      </span>
      {a !== undefined ? <span className="n a">{a}</span> : null}
      {b !== undefined ? <span className="n b">{b}</span> : null}
      {c !== undefined ? <span className="n c">{c}</span> : null}
    </>
  );
  return to && id ? (
    <button
      type="button"
      className={`part${on ? ' on' : ''}`}
      data-row="to"
      data-id={id}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        open(id, to);
      }}
    >
      {inside}
    </button>
  ) : (
    <div className={`part${whole ? ' whole' : ''}`}>{inside}</div>
  );
}
export function Head({
  face,
  name,
  sub,
  figure,
  more,
  press,
  on,
}: {
  face?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  figure?: ReactNode;
  more?: ReactNode;
  press?: () => void;
  on?: boolean;
}): JSX.Element {
  return (
    <header
      {...(press
        ? {
            role: 'button',
            tabIndex: -1,
            'data-row': 'press',
            className: `press${on ? ' on' : ''}`,
            onClick: press,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                if (!e.repeat) press();
              }
            },
          }
        : {})}
    >
      {face}
      <div className="title">
        <h2>{name}</h2>
        <p>{sub}</p>
      </div>
      <div className="figure">
        <b>{figure}</b>
        <p>{more}</p>
      </div>
    </header>
  );
}
export const Words = ({ children, warn }: { children: ReactNode; warn?: boolean }): JSX.Element => (
  <p className={`words${warn ? ' warn' : ''}`}>{children}</p>
);
export function Tabs<T extends string>({
  of,
  on,
  set,
  children,
}: {
  of: readonly (readonly [T, string])[];
  on: T;
  set(v: T): void;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className="tabs" role="tablist">
      {of.map(([k, w]) => (
        <button key={k} type="button" role="tab" tabIndex={-1} aria-selected={k === on} onClick={() => set(k)}>
          {w}
        </button>
      ))}
      {children ? <span>{children}</span> : null}
    </div>
  );
}
/** Where a person types an amount or a price. Every key is answered below at once. */
export function Field({
  label,
  value,
  set,
  unit,
  onUnit,
  wrong,
  main,
  placeholder,
  go,
  wide,
  near,
}: {
  label: string;
  value: string;
  set(v: string): void;
  unit?: ReactNode;
  onUnit?: (() => void) | undefined;
  wrong?: string | null;
  main?: boolean;
  placeholder?: string;
  go?: () => void;
  wide?: boolean;
  /** It is a price, and this is the one of now. */ near?: string | null | undefined;
}): JSX.Element {
  const n = useNumber(value, set, { words: true, counts: near === undefined ? undefined : { near } });
  return (
    <label className={`field${wrong ? ' wrong' : ''}${wide ? ' long' : ''}`}>
      <span>{label}</span>
      <input
        value={wide ? value : n.value}
        data-main={main || undefined}
        data-field=""
        inputMode={wide ? 'text' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={!!wrong}
        onFocus={(e) => e.target.select()}
        onChange={(e) => (wide ? set(e.target.value) : n.onChange(e))}
        onBlur={n.left}
        onKeyDown={(e) => {
          if (go && pressedEnter(e)) go();
        }}
      />
      {onUnit ? (
        <button
          type="button"
          tabIndex={-1}
          className="unit"
          onClick={(e) => {
            e.preventDefault();
            onUnit();
          }}
        >
          {unit}
        </button>
      ) : unit ? (
        <em>{unit}</em>
      ) : null}
    </label>
  );
}
/** `near`: these are distances from a price that moves, so the chosen one stays marked while it does. */
export const Chips = ({
  of,
  set,
  on,
  near,
}: {
  near?: boolean;
  of: readonly (readonly [string, string])[];
  set(v: string): void;
  on?: string;
}): JSX.Element => (
  <div className="chips">
    {of.map(([w, v]) => (
      <button
        key={w}
        type="button"
        tabIndex={-1}
        data-chip=""
        aria-pressed={v === on || (!!near && Math.abs(Number(v) / Number(on) - 1) < 0.004)}
        onClick={() => set(v)}
      >
        {w}
      </button>
    ))}
  </div>
);
/** The one thing a person has to allow first. It stands where the review would stand, because without it there is none; when it is done, the review is there again. */
export interface Step {
  words: string;
  /** See `Problem.next`. */ ends?: true;
  start(): Promise<void>;
}
export const stepOf = (p: Problem | undefined): Step | undefined => (p?.weight === 'stops' ? p.next : undefined);
/** The same, and for whoever isn't signed in it is the sign-in, where this house has a door. */
export function useStepOf(p: Problem | undefined): Step | undefined {
  const door = useDoor();
  return door && p?.weight === 'stops' && p.field === 'account' ? door : stepOf(p);
}
/** The way to the sign-in, for whoever isn't signed in: what is kept with an account can't be set without one. `anew`: to the page that makes an account. */
export function useDoor(anew = false): Step | undefined {
  const { leave, plug } = useContext(HouseIs),
    visitor = useKnown(plug.who)?.as === 'visitor';
  if (!visitor || !leave) return undefined;
  return anew
    ? { words: 'Create an account', start: async () => void leave({ room: 'door', part: 'new' }) }
    : { words: 'Sign in', start: async () => void leave({ room: 'door' }) };
}
/** What is missing before anything can leave; `wallet`: only when the wallet itself isn't open, which is all that a move of money needs. */
export function useStep(wallet?: 'wallet'): Step | undefined {
  const next = useKnown(usePlug().who)?.next;
  return next && (!wallet || next.wallet) ? next : undefined;
}
export function Go({
  children,
  press,
  off,
  kind = '',
  hint = ENTER,
  step,
}: {
  children: ReactNode;
  press(): void;
  off?: boolean;
  kind?: string;
  hint?: string;
  step?: Step | undefined;
}): JSX.Element {
  const go = useMeant(step?.words ?? '', !step && !!off, () => (step ? void step.start() : press()));
  return (
    <div className="gobox">
      <button key={step?.words} type="button" className={`go ${kind}`} data-go="" {...go}>
        {step ? step.words : children}
        <kbd>{hint}</kbd>
      </button>
    </div>
  );
}
export const good = (t: string): Dec | null => (isDec(t) && cmp(t.trim(), '0') > 0 ? t.trim() : null);
/** A price or an amount as it was typed, with or without a dollar sign. Undefined: nothing was typed. Null: something was, and it can't be read, so nothing may be put in its place. */
export function typedNumber(t: string): Dec | null | undefined {
  const all = t.trim(),
    x = all.replace(/^\$\s*/, '');
  return !all ? undefined : good(plainly(x));
}
/** "0.01 btc" and "$500" say themselves what they count: `in` is null when only a number was typed. An amount in anything else can't be read here, so it isn't one. */
export function amountSaid(t: string, symbol: string | undefined): { n: Dec | null; in: 'dollars' | 'coins' | null } {
  const m = /^\s*(\$)?\s*([\d.,]*)\s*(\$|usdc|usd|dollars?|[a-z]+)?\s*$/i.exec(withoutDoubt(t)),
    word = m?.[3]?.toLowerCase(),
    // While it waits for an answer it is no amount, and what was typed beside it still says what it counts.
    n = unsureIn(t) ? null : (typedNumber(m?.[2] ?? '') ?? null),
    coins = !!word && word === symbol?.toLowerCase();
  if (word && !coins && !/^(\$|usdc?|dollars?)$/.test(word)) return { n: null, in: null };
  return { n, in: m?.[1] || (word && !coins) ? 'dollars' : coins ? 'coins' : null };
}
export function useSize<E extends HTMLElement>(
  first: 'observed' | 'before paint' = 'observed',
  /** Its `data-ahead`, where the room is built ahead. */ name?: string,
): [React.RefObject<E | null>, Box] {
  const ref = useRef<E>(null),
    ahead = useBoxAhead(name),
    [seen, set] = useState<Box>(),
    is = seen ?? ahead ?? NO_BOX;
  const look = useEffectEvent((w: number, h: number) => (w === is.w && h === is.h ? undefined : set({ w, h })));
  useLayoutEffect(() => {
    const el = ref.current;
    if (first === 'before paint' && el) look(el.clientWidth, el.clientHeight);
  }, [first]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = new ResizeObserver(() => look(el.clientWidth, el.clientHeight));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, is];
}
const NO_BOX: Box = { w: 0, h: 0 };
/** What is left of a column below its last line, in lines. Whoever stands there gets the number, and is not drawn when it is too small. */
export function Rest({ least = 4, children }: { least?: number; children: (rows: number) => ReactNode }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null),
    [rows, set] = useState(0);
  useEffect(() => {
    const el = ref.current,
      box = el?.parentElement;
    if (!el || !box) return;
    const look = (): void =>
      set(
        Math.max(
          0,
          Math.floor((box.clientHeight - (el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop)) / 25),
        ),
      );
    // What it draws itself changes nothing above it. If it measured again for that, a line that no longer fits by a hair would come and go without
    // end, and right after a press the browser never got out of it: the whole page stood still.
    const lines = new MutationObserver((changes) => {
        if (changes.some((x) => !el.contains(x.target))) look();
      }),
      size = new ResizeObserver(look);
    lines.observe(box, { childList: true, subtree: true });
    size.observe(box);
    look();
    return () => {
      lines.disconnect();
      size.disconnect();
    };
  }, []);
  return (
    // The space above its first line belongs inside it, or the spot that is measured moves as soon as the line stands.
    <div ref={ref} style={{ display: 'flow-root' }}>
      {rows >= least ? children(rows) : null}
    </div>
  );
}

/**
 * The engine counts in USDC; a person reads dollars. "200 USDC" becomes "$200"; where the coin itself matters, it is named on its own line. "≈" is said as
 * a word, and no line ends between a minus and its figure. A place that only the desk has gets the name it has here.
 */
export const plain = (w: string): string =>
  dollars(w.replace(/^(?:\w+:)?(\w+)-(?:PERP|USDC) /, '$1 '))
    .replace(/≈ ?(?=[−$\d])/g, 'about ')
    .replace(/−(?=[$\d])/g, '−\u2060')
    .replace(/, Reduce only\b/, '. It can only make your trade smaller')
    .replace(LOOK_ON_DESK, LOOK_FROM_HOME);

/** The coins most people know, the largest first. The rest follow by what is traded in a day. */
const BIG = [
  'BTC',
  'ETH',
  'XRP',
  'BNB',
  'SOL',
  'DOGE',
  'TRX',
  'ADA',
  'HYPE',
  'LINK',
  'XLM',
  'SUI',
  'BCH',
  'AVAX',
  'LTC',
  'TON',
  'HBAR',
  'SHIB',
  'DOT',
  'UNI',
  'XMR',
  'PEPE',
  'AAVE',
  'NEAR',
  'APT',
  'ICP',
  'ETC',
  'ONDO',
  'POL',
  'ARB',
  'ENA',
  'TAO',
  'ATOM',
  'FIL',
  'OP',
  'RENDER',
  'INJ',
  'TIA',
  'SEI',
  'JUP',
  'WLD',
  'BONK',
  'LDO',
  'CRV',
  'PENGU',
  'TRUMP',
  'FARTCOIN',
  'PUMP',
];
/** A coin a person buys to own: crypto with a market of its own, never a dollar coin, nor one that only stands for another. */
export const ownable = (a: Asset): boolean =>
  a.group === 'crypto' &&
  !!a.own &&
  a.markets.length > 1 &&
  !/ - |^XAU|^PAXG/i.test(`${a.symbol} ${a.name ?? ''}`) &&
  !/USD|EUR|^DAI$|^U(BTC|ETH|SOL)$/i.test(a.symbol) &&
  !/wrapped|staked|bridged|tokeni[sz]ed|xstock|dollar|euro/i.test(a.name ?? '');
export function biggest(all: readonly Asset[], traded: (a: Asset) => number): Asset[] {
  const at = (a: Asset): number => {
    const i = BIG.indexOf(a.symbol.replace(/^K/, ''));
    return i < 0 ? 999 : i;
  };
  return all.filter(ownable).sort((a, b) => at(a) - at(b) || traded(b) - traded(a));
}
