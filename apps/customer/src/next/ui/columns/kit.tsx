/** The few pieces every page is made of: a head, a section, a row, a field, a button. All stand on the same lines, 25 px apart. */
import { dayOf, type DayMove } from '../../base/day.ts';
import { DaySpan, NyMark } from '../../base/day-words.tsx';
import { SHUT, SignPath } from './sign.tsx';
import { createContext, memo, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { places } from '../../base/dec.ts';
import { noLess } from '../../base/cents.ts';
import { useBoxAhead, type Box } from '../../base/boxes-ahead.tsx';
import { farTold, stopEntry } from '../../base/distance.ts';
import { waitingSize } from '../../base/waiting-size.ts';
import { dollars } from '../../base/dollars.ts';
import { LOOK_FROM_HOME, LOOK_ON_DESK } from '../../base/where-orders.ts';
import * as f from '../../base/format.ts';
import type { ProductProps } from '../../base/house.ts';
import { someRead, type SomeRead } from '../../base/known.ts';
import { useLive, useNow, usePart } from '../../base/use-live.ts';
import type { Order, Dec, Live, Market, MarketId, Plug, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { State } from '../../base/command/index.ts';
import { Coin } from '../app/coin.tsx';
import type { Times } from './times.tsx';
import { known, type Need, type Page } from './trail.ts';
import { many, cash, seen, priced, tone, pct } from './figure.ts';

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
/** Opens a page beside this one. */
export function useOpen(): (id: string, page: Page | null, walk?: boolean) => void {
  const h = useContext(HouseIs),
    c = useContext(ColIs);
  return (id, page, walk) => h.open(c.lane, c.at, id, page, walk);
}
export const NEVER: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
export const useKnown = <T,>(live: Live<T> | undefined): T | null => known(useLive<T>(live ?? NEVER));
export const useSomeRead = <T,>(live: Live<readonly T[]> | undefined): SomeRead<T> => someRead(useLive<readonly T[]>(live ?? NEVER));
/** `free` is what a share of a sale is a share of, `all` what lies there. Null: not known, and then no share is offered. */
export interface SaleBalance {
  free: Dec | null;
  all: Dec | null;
  words: string;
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
/** What stands under a need: what it costs and in what case, or that nobody knows. Money that waits costs nothing. */
export const costOf = (n: Need): string =>
  n.cost
    ? `${cash(noLess(n.cost))}${n.when ? ` ${n.when}` : ''}`
    : (n.says ?? (n.market ? 'What that can cost isn’t known right now' : 'It stays where it is until then'));
/** A waiting order on a chart, in a list or in the answer to a question. */
export const waitingOrder = (o: Order): string =>
  `${stopEntry(o) ? `Stop entry, ${o.side}` : o.side === 'buy' ? 'Buy' : 'Sell'} ${many(waitingSize(o))}`;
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
export const quoteOf = <P extends string | number | null>(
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
  percent:
    'M12.300 3.700l-8.600 8.600M5 3.300a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400zM11 9.300a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400z',
  grows: 'M8 13.500V7.500M8 9.500C8 6.800 6.200 5 3 5c0 2.800 1.800 4.500 5 4.500zM8 7.500c0-3 1.900-5 5-5 0 3.200-1.900 5-5 5z',
  card: 'M2.500 4h11v8h-11zM2.500 7h11',
  shield: 'M8 2l5 1.800v3.700c0 3-2 5.200-5 6.500-3-1.300-5-3.500-5-6.500V3.800zM5.800 8l1.600 1.600 2.900-3',
  mic: 'M8 2.2a2.2 2.2 0 0 0-2.2 2.2v3.4a2.2 2.2 0 0 0 4.4 0V4.4A2.2 2.2 0 0 0 8 2.2zM4 7.8a4 4 0 0 0 8 0M8 11.8v2.2M6 14h4',
};
export function Sign({ of }: { of: keyof typeof PATHS | string }): JSX.Element {
  return <SignPath d={PATHS[of] ?? PATHS['line']} />;
}
/** The one thing a person has to allow first. It stands where the review would stand, because without it there is none; when it is done, the review is there again. */
export interface Step {
  words: string;
  /** See `Problem.next`. */ ends?: true;
  start(): Promise<void>;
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
