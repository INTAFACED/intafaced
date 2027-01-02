import { useOverTime, useSpreads } from '../../columns/spread';
import { workingSpread } from '../../../base/spread';
import { later } from '../../columns/later';
import { recordedOffered } from '../../../base/recorded';
import { guestTitle } from '../parts/guest-title';
import { PreviewCanvas, usePreviewMarket } from '../ChartPreview';
// Any box can be anything, and it stays where I put it.
import { useFinish } from '../look/finish';
import {
  Activity,
  Component,
  createContext,
  memo,
  startTransition,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type PointerEvent as Press,
  type KeyboardEvent as Key,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { base, Shell, useFeed, useMarket, usePlug, useShell, val, Tool, Icon } from '../core';
import type { ChartChoice } from '../chart';
import { readInterval } from '../chart/steps';
import { changed, tuned } from '../chart/names';
import { FrameContext, type Part } from '../parts';
import views from '../parts/index';
import { useGuest } from '../parts/TakeOver';
import { Strip } from '../parts/Markets';
import { madeOf, useBox } from '../chart';
import { beginsOn, type Box, kinds, type Link } from './desks';
import { KINDS, marks, sends } from './kinds';
import { type Group, groups, type Id, ids, type Rect, stand } from './layout';
import { place } from './place';
import { saidAt } from './said-at';
import { Hand } from './hand';
import { roomOf, sharpOf } from '../../../base/size';
import { wanted } from '../../../base/wanted';
import { boxOf, type Now, Store } from './store';
import { BoxMenu, Mark } from './BoxMenu';
import { type KeysAsk, MainAsks, type OrderAt, useOrderAsk, useUnasked } from './order-ask';
import { Pop } from './Pop';
import { useKeys } from './keys';
import { useWaits } from '../waits';
import './boxes.css';
import './narrow.css';
import { DeskSeat, DeskSize } from '../../../base/desk-entry';
import { keys } from '../../../base/keys';
import { nextFrame } from '../../../base/windows';
import { afterNextPicture } from '../../../base/free';
import { builtBehind, whenLaidOut } from '../../../base/rest';
import { way } from '../../../base/way';
import { useAskAtHand } from '../../../base/ask-ahead';
import { usePast } from '../past/now';

function MarketBar({ market }: { market: string }) {
  const preview = usePreviewMarket(),
    shell = useShell(),
    m = useMarket(market === shell.market && preview ? preview.id : market);
  return m ? <Strip m={m} /> : <section className="strip panel" />;
}
/** Every kind of box: what the desk's designer drew, and the bar over a market. */
export const parts: readonly Part[] = [
  ...views,
  {
    kind: 'strip',
    ...KINDS.strip,
    first: undefined,
    view: MarketBar,
  },
];
export const partOf = (kind: string) => parts.find((p) => p.kind === kind);
export { kinds };

/** `homes`: how each box in a window of its own comes back. `room` opens a whole desk in one. */
export type Bench = {
  store: Store;
  hand: Hand;
  windows: Map<Id, Window>;
  homes: Map<Id, () => void>;
  separate: boolean;
  /** The order panels of every window that follow the order. */ orders: Set<OrderAt>;
  second: (on: string) => Bench;
  room: (id: string) => void;
};
export const BenchContext = createContext<Bench>(null!);
export const useBench = () => useContext(BenchContext);
export function useDesk(): Now {
  const { store } = useBench();
  return useSyncExternalStore(store.watch, store.read);
}
function useSome<T>(pick: (n: Now) => T): T {
  const { store } = useBench();
  return useSyncExternalStore(store.watch, () => pick(store.read()));
}

/** Around the whole desk, so that the bar above, ⌘K and the boxes speak of the same thing. */
export function Bench({ children, bolder, keys }: { children: ReactNode; bolder?: boolean; keys?: KeysAsk }) {
  const p = usePlug(),
    came = useContext(DeskSeat),
    size = useContext(DeskSize),
    seat = p.borrowed ? null : came,
    { market } = useShell(),
    past = usePast(),
    front = useRef(market);
  front.current = market;
  const begins = useRef(!!bolder),
    opens = useRef(size);
  const bench = useMemo<Bench>(() => {
    const top = () => {
      // In a replay the prices come one after another. Lined up by those, each small chart would show the first market again.
      const lists = past?.real ?? p,
        all = val(lists.markets.read()),
        quotes = val(lists.quotes.read());
      // What is open comes first, the largest in front; then what the film showed them; then the most traded.
      const held = [...(val(p.positions.read()) ?? [])].sort((a, b) => Number(b.value) - Number(a.value)).map((x) => x.market),
        traded = (all ?? [])
          .filter((m) => m.open && m.kind === 'perp' && quotes?.[m.id]?.volume24h)
          .sort((a, b) => Number(quotes?.[b.id]?.volume24h) - Number(quotes?.[a.id]?.volume24h));
      return [
        ...new Set([
          ...held,
          ...(seat?.charts ?? []).flatMap(({ coin }) => traded.find((m) => m.base === coin)?.id ?? []),
          ...traded
            .filter((m) => m.group === 'crypto')
            .slice(0, 24)
            .map((m) => m.id),
        ]),
      ];
    };
    const kept = p.kept?.<unknown>('desk:boxes', null) ?? null;
    const orders = new Set<OrderAt>();
    const make = (store: Store, separate = false): Bench => ({
      separate,
      orders,
      store,
      hand: new Hand(store),
      windows: new Map(),
      homes: new Map(),
      room: () => {},
      second: (on) => make(new Store(kinds, kept, undefined, top, { on, opener: store }), true),
    });
    const room = typeof window !== 'undefined' ? roomOf(window, opens.current ?? undefined) : null;
    // The bars above and below, as `desk.css` puts them on whole dots. One point off, and the whole desk is drawn and laid out twice as it opens.
    const sharp = !room ? 1 : opens.current === null ? sharpOf() : (devicePixelRatio || 1) * opens.current,
      on = (v: number): number => Math.round(v * sharp) / sharp;
    const initialArea =
      room && room.w > 8 && room.h > 62
        ? { w: Math.max(300, Math.round(room.w - 8)), h: Math.max(200, Math.round(room.h - on(39) - on(23))) }
        : undefined;
    const main = make(
      new Store(
        kinds,
        kept,
        val(p.kept?.<unknown>('desk:my-layouts', null).read() ?? { is: 'loading' }),
        top,
        undefined,
        seat?.desk ?? (begins.current ? beginsOn(initialArea?.w ?? 0) : undefined),
        initialArea,
        seat
          ? {
              box: p.replayAt === undefined ? seat.box : null,
              steps: seat.charts.map((c) => c.step),
              // In a recorded minute nobody gets up from their own desk.
              ...(p.replayAt === undefined ? { sits: seat.sits, gotUp: seat.gotUp } : {}),
            }
          : undefined,
      ),
    );
    // A desk that is built behind Home draws its boxes for this market at once, and not all of them again in the press that opens it.
    main.store.face(front.current, !!p.borrowed);
    return main;
  }, [p, seat, past]);
  // The small charts are drawn one picture after the rest and would ask for their candles only then. They stood last, in a wide window half a second.
  useAskAtHand(p, () =>
    bench.store
      .soon(market)
      .map((b) => p.candles(b.market, madeOf({ ...(partOf('chart')!.first as ChartChoice), ...(b.chosen as object) }.step), 'chart')),
  );
  useEffect(() => {
    const stop = bench.store.listen(),
      id = p.borrowed ? null : wanted('desk');
    if (id) bench.store.brings(id);
    return stop;
  }, [bench, p]);
  useEffect(() => {
    const meet = () => bench.store.meet(!!val(p.markets.read()) && !!val(p.quotes.read()) && !!val(p.positions.read()));
    const offs = [p.markets.watch(meet), p.quotes.watch(meet), p.positions.watch(meet)];
    meet();
    return () => offs.forEach((off) => off());
  }, [bench, p]);
  // Whoever leaves the desk takes nothing apart: what stood in its own window is back in its place.
  useEffect(
    () => () => {
      for (const home of Array.from(bench.homes.values())) home();
    },
    [bench],
  );
  return (
    <BenchContext.Provider value={bench}>
      <MainAsks keys={keys}>{children}</MainAsks>
    </BenchContext.Provider>
  );
}
/** The market a box shows, worked out through its link. */
export const marketOf = (b: Box | undefined, n: Now, main: string) =>
  !b || b.link === 1 ? main : b.link === 0 ? (b.market ?? main) : (n.desks.links[b.link] ?? main);

const Keys = later(() => import('./WindowKeys').then((m) => m.WindowKeys));
/** What explains the trading keys in another window. It comes with the first such window, and until then nothing is missing there. */
export function KeysThere({ win }: { win: Window }) {
  const { is: It } = Keys.useWay(true);
  return It ? <It win={win} /> : null;
}
class Guard extends Component<{ name: string; close: () => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  private last = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError() {
    return { broken: true };
  }
  /** The first time it starts again by itself; when that doesn't last a minute, a person decides. */
  override componentDidCatch(error: unknown) {
    // As in guard.tsx: it starts again before most people see it, and without this nobody else would know.
    reportError(error);
    const now = Date.now();
    if (now - this.last > 60_000) this.again = setTimeout(() => this.setState({ broken: false }), 700);
    this.last = now;
  }
  override componentWillUnmount() {
    clearTimeout(this.again);
  }
  override render() {
    return this.state.broken ? (
      <section className="panel boxBroken">
        <div className="head">
          <b>{this.props.name}</b>
        </div>
        <div className="pending">
          <p>This box stopped. The rest goes on.</p>
          <div className="chips">
            <button className="minor" onClick={() => this.setState({ broken: false })}>
              Start again
            </button>
            <button className="minor" onClick={this.props.close}>
              Close box
            </button>
          </div>
        </div>
      </section>
    ) : (
      this.props.children
    );
  }
}
function Count({ kind }: { kind: string }) {
  const p = usePlug(),
    s = useFeed<readonly unknown[]>(kind === 'positions' ? p.positions : p.orders),
    waits = useWaits(),
    spreads = val(useSpreads(p))?.filter(workingSpread).length ?? 0,
    timed = useOverTime(p);
  return s.is === 'known' && (kind === 'positions' || (kind === 'orders' && timed.is === 'known')) ? (
    <small>{s.value.length + (kind === 'orders' ? waits.length + spreads + (val(timed)?.length ?? 0) : 0)}</small>
  ) : null;
}
export const nameOf = (n: Now, id: Id, market: string, guest: boolean): string => {
  const b = boxOf(n, id),
    part = partOf(b?.kind ?? '');
  if (b?.kind === 'chart' && Object.values(n.desk.boxes).filter((x) => x.kind === 'chart').length > 1) {
    const step = (b.chosen as { step?: string } | undefined)?.step;
    return base(marketOf(b, n, market)) + (step ? ' ' + step : '');
  }
  return (guest && b ? guestTitle(b.kind, recordedOffered()) : undefined) ?? part?.name ?? 'Box';
};
export function useName(id: Id) {
  const { market } = useShell(),
    guest = !!useGuest();
  return useSome((n) => nameOf(n, id, market, guest));
}
function Tab({ id, g }: { id: Id; g: Group }) {
  const { store } = useBench(),
    name = useName(id),
    kind = useSome((n) => n.desk.boxes[id]?.kind ?? '');
  return (
    <button
      role="tab"
      aria-selected={g.on === id}
      tabIndex={g.on === id ? 0 : -1}
      data-tab={id}
      className={g.on === id ? 'active' : ''}
      onClick={() => store.show(id)}
      onAuxClick={(e) => {
        if (e.button === 1) store.close([id], name);
      }}
    >
      <span>{name}</span>
      <Count kind={kind} />
    </button>
  );
}
// Measure the complete rows together. A hidden tab has no width, and moving one
// button can change the space left for the other tabs and the overflow menu.
interface TabMeasure {
  row: HTMLElement;
  more: HTMLElement;
  tabs: HTMLElement[];
  show(out: Id[]): void;
}
/** How wide it really is, in its own pixels. `offsetWidth` rounds, and a name half a pixel short of room already ends in "…". */
const wideOf = (el: HTMLElement): number => parseFloat(getComputedStyle(el).width) || 0;
function fitRows(rows: Set<TabMeasure>) {
  for (const { tabs, more } of rows) {
    for (const t of tabs) if (t.hidden) t.hidden = false;
    if (!more.hidden) more.hidden = true;
  }
  const crowded = [...rows].filter(({ row }) => row.scrollWidth > row.clientWidth + 1);
  // Beside the number the open tab may shrink, so every tab is measured before the number stands there.
  const widths = new Map(
    crowded.map(({ row, tabs }) => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      return [row, new Map(tabs.map((t) => [t, wideOf(t) + gap]))];
    }),
  );
  for (const { more } of crowded) more.hidden = false;
  const hidden = new Map<TabMeasure, Id[]>();
  for (const item of crowded) {
    const { row, tabs, more } = item;
    const wide = widths.get(row)!,
      front = tabs.find((t) => t.classList.contains('active'));
    let room = wideOf(row) - wideOf(more) - (front ? wide.get(front)! : 0),
      full = false;
    const out: Id[] = [];
    for (const t of tabs) {
      if (t === front) continue;
      full ||= wide.get(t)! > room;
      if (full) out.push(t.dataset.tab!);
      else room -= wide.get(t)!;
    }
    hidden.set(item, out);
  }
  for (const [item, out] of hidden) for (const t of item.tabs) t.hidden = out.includes(t.dataset.tab!);
  // The count and menu must agree with the buttons in this same picture.
  flushSync(() => {
    for (const row of rows) row.show(hidden.get(row) ?? []);
  });
}

const tabEyes = new WeakMap<Window, ResizeObserver>();
const measured = new WeakMap<Element, TabMeasure>();
function watchRow(item: TabMeasure) {
  const { row, tabs } = item,
    win = row.ownerDocument.defaultView ?? window;
  let eye = tabEyes.get(win);
  if (!eye) {
    eye = new win.ResizeObserver((entries) => {
      const rows = new Set<TabMeasure>();
      for (const entry of entries) {
        const item = measured.get(entry.target);
        if (item) rows.add(item);
      }
      fitRows(rows);
    });
    tabEyes.set(win, eye);
  }
  const parts = [row, row.parentElement!, ...tabs];
  for (const el of parts) {
    measured.set(el, item);
    eye.observe(el);
  }
  return () => {
    for (const el of parts) {
      measured.delete(el);
      eye.unobserve(el);
    }
  };
}

/** The tabs that can be read whole. The others stand in a menu that says how many they are. */
function TabRow({ g }: { g: Group }) {
  const { store, hand } = useBench(),
    ref = useRef<HTMLDivElement>(null),
    [rest, setRest] = useState<readonly Id[]>([]);
  useLayoutEffect(() => {
    const row = ref.current!;
    return watchRow({
      row,
      more: row.querySelector<HTMLElement>('[data-rest]')!,
      tabs: [...row.querySelectorAll<HTMLElement>('[data-tab]')],
      show: (out) => setRest((was) => (was.join() === out.join() ? was : out)),
    });
  }, [g]);
  // Every tab's box draws a row of its own, so an arrow's keyboard goes over to the row that has just come up with the new tab.
  useLayoutEffect(() => {
    if (!hand.tabTo || !g.tabs.includes(hand.tabTo)) return;
    const row = ref.current!,
      at = row.ownerDocument.activeElement,
      meant = hand.tabTo === g.on;
    hand.tabTo = null;
    // A chart can come a moment later than its box. Whoever has gone on to something else by then stays there.
    if (meant && (!at || at === row.ownerDocument.body || at.closest('[data-tab]'))) {
      const tab = row.querySelector<HTMLElement>(`[data-tab="${g.on}"]`);
      if (tab) {
        tab.hidden = false;
        tab.focus();
      }
    }
  }, [g, hand]);
  return (
    <div className="boxTabs" ref={ref}>
      <div
        className="tabList"
        role="tablist"
        onKeyDown={(e: Key) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d || e.altKey) return;
          e.preventDefault();
          const to = g.tabs[(g.tabs.indexOf(g.on) + d + g.tabs.length) % g.tabs.length]!;
          hand.tabTo = to;
          store.show(to);
        }}
      >
        {g.tabs.map((id) => (
          <Tab key={id} id={id} g={g} />
        ))}
      </div>
      <Pop kind="tabRest" label={`${rest.length} more`} data-rest="" hidden face={`+${rest.length}`}>
        {(close) =>
          rest.map((id, i) => (
            <TabLine
              key={id}
              id={id}
              start={!i}
              pick={() => {
                store.show(id);
                close();
              }}
            />
          ))
        }
      </Pop>
    </div>
  );
}
function TabLine({ id, start, pick }: { id: Id; start: boolean; pick: () => void }) {
  const name = useName(id),
    kind = useSome((n) => n.desk.boxes[id]?.kind ?? '');
  return (
    <button data-start={start ? '' : undefined} onClick={pick}>
      <span>{name}</span>
      <Count kind={kind} />
    </button>
  );
}

/** A direct visit skips the Desk button's early read. While this visible panel waits for its frame,
 * join the same feed its chart will take over in a layout effect, before this passive effect lets go. */
function FirstCandles({ market, chosen }: { market: string; chosen: unknown }) {
  const plug = usePlug(),
    listed = useMarket(market)?.id,
    step = (chosen as Partial<ChartChoice> | undefined)?.step;
  useEffect(() => {
    if (!listed || plug.borrowed || plug.replayAt !== undefined || typeof step !== 'string' || readInterval(step) !== step) return;
    const feed = plug.candles(listed, madeOf(step), 'chart');
    if (feed.read().is === 'loading') return feed.watch(() => {});
  }, [plug, listed, step]);
  return null;
}

/** What the desk opens with: its bar, its charts and the order. */
const FIRST: ReadonlySet<string> = new Set(['strip', 'chart', 'ticket']);
/**
 * Whether the lists are still to come. A desk that was built behind Home connected all of its boxes to their prices inside the press that opened it, so the
 * hand waited for every list. Now what it opens with comes first and the lists two pictures later, each in the place it has. That is for the first way in
 * alone, which draws its lines from box to box meanwhile (`desk-way.ts`). Without those, all of it comes at once.
 */
function useListsLater(): boolean {
  const { watchlist } = usePlug();
  const [toCome, set] = useState(builtBehind);
  useLayoutEffect(() => {
    if (!toCome) return;
    if (!way.runs) return set(false);
    let left = false;
    // Nobody on Home has to have read it, and the list shows nothing before it is read anew. So that read starts with the press, and not with the list.
    const read = watchlist.watch(() => {});
    // In one stroke: each list reads what is true now before it is seen.
    afterNextPicture(() => afterNextPicture(() => left || flushSync(() => set(false))));
    return () => {
      left = true;
      read();
    };
  }, [toCome, watchlist]);
  return toCome;
}

/** What stands in a box. It never moves in React, so it keeps its state wherever its box goes, also into another window. */
const Content = memo(function Content({
  id,
  at,
  seat,
  box,
  g,
  rect,
  shown,
  comes,
  marked,
}: {
  id: Id;
  /** The same id, with `@` when it stands in its own window. */ at: Id;
  /** Its place in React, which goes along into a window of its own. */ seat: string;
  box: Box;
  g: Group | null;
  rect: { w: number; h: number };
  shown: boolean;
  /** It isn't connected yet (`useListsLater`). */ comes: boolean;
  /** Its head says its group. */ marked: boolean;
}) {
  const bench = useBench(),
    { store, hand } = bench,
    shell = useShell(),
    part = partOf(box.kind),
    name = part?.name ?? 'Box';
  const main = shell.market,
    market = useSome((n) => marketOf(box, n, main)),
    full = useSome((n) => n.full === at),
    // Its market isn't known yet. Until then it stays quiet: it never shows the big chart's for a moment.
    waits = useSome((n) => box.kind === 'chart' && box.link === 0 && !box.market && !n.found);
  // Activity stops the ticket's own effects while another tab is open, even before the ticket's first visit.
  const hiddenTicket = !shown && box.kind === 'ticket';
  useLayoutEffect(() => (hiddenTicket ? shell.drafts?.stands(market, seat, true) : undefined), [hiddenTicket, shell.drafts, market, seat]);
  const seen = useRef(shown);
  if (shown) seen.current = true;
  // Secondary (beside) charts mount one animation frame after the primary desk so Frame 1 stays lean and responsive,
  // while rendering a matching `.panel` shell immediately for layout measurement and zero shift.
  const defer = box.kind === 'chart' && box.link !== 1;
  const [hydrated, hydrate] = useState(!defer);
  const ready = !defer || hydrated;
  useEffect(() => {
    if (ready || !shown) return;
    const win = hand.slots.get(id)?.ownerDocument.defaultView ?? window;
    return nextFrame(() => startTransition(() => hydrate(true)), win);
  }, [ready, shown, hand, id]);
  const tabs = g && g.tabs.length > 1;
  // The order is shared even when the other window looks like a self-contained desk. Whatever would move it from there asks first.
  const outside = bench.separate || at !== id,
    where = (at !== id && bench.windows.get(id)) || bench,
    { ask, asks, question } = useOrderAsk(
      where,
      outside
        ? {
            lead: box.kind === 'ticket' ? 'Every order panel shares one market.' : `${name} is linked to the order.`,
            hint: (from, to) =>
              part?.market || sends(box.kind)
                ? `To explore separately, keep ${base(from)} and choose another group in the ${name} header.`
                : `To look at ${base(to)} separately, keep ${base(from)} and use a chart in another group.`,
          }
        : null,
      shown && box.link,
    ),
    follows = box.kind === 'ticket' && box.link === 1;
  useLayoutEffect(() => {
    if (!follows) return;
    const one = { seat, where };
    bench.orders.add(one);
    return () => void bench.orders.delete(one);
  }, [follows, seat, where, bench]);
  const frame = useMemo(
    () => ({
      tabs: tabs ? <TabRow g={g} /> : null,
      mark: marked || (outside && (part?.market || sends(box.kind))) ? <Mark id={at} outside={outside} /> : null,
      menu: <BoxMenu id={at} />,
    }),
    [tabs, g, marked, part, box.kind, at, outside],
  );
  const here = useMemo<typeof shell>(
    () => ({
      ...shell,
      // Rows and the market picker in the head must ask the same question.
      ...asks,
      // In a box that has a market of its own, "find a market" means this box.
      popup: (what: Parameters<typeof shell.popup>[0], text?: string) => {
        if (what === 'search' && !text && box.link !== 1)
          (
            hand.slots.get(id)?.querySelector<HTMLElement>('[data-pick]') ?? hand.slots.get(id)?.querySelector<HTMLElement>('[data-menu]')
          )?.click();
        else shell.popup(what, text);
      },
      workspace: full ? ('Chart focus' as const) : ('Trading' as const),
      layout: () => store.fill(id),
    }),
    [shell, box.link, id, full, store, hand, asks],
  );
  const toTrade = useToTrade();
  if (!part || !seen.current) return null;
  const View = part.view;
  // One press on a position turns the desk to that trade; the same press again brings back what stood there.
  const go = (m: string) => {
    if (box.kind === 'positions') {
      const { turned } = store.read();
      ask(turned?.to === m ? turned.from : m, () => toTrade(m));
    } else if (box.link === 1) here.go('desk', m);
    else {
      store.market(at, m);
      if (sends(box.kind) && box.link && !store.joined(box.link, null, true))
        store.tell(`${base(m)} went to group ${box.link}. No panel here shows that group yet.`);
    }
  };
  const chart = box.kind === 'chart';
  return (
    <Activity mode={shown && !comes ? 'visible' : 'hidden'}>
      <FrameContext.Provider value={frame}>
        <Shell.Provider value={here}>
          <Guard name={name} close={() => store.close([id], name)}>
            {ready && !waits ? (
              <>
                <View
                  id={id}
                  seat={seat}
                  market={market}
                  show={(m) => {
                    store.onCharts.market(at, market, m);
                    go(m);
                  }}
                  {...(chart && { steps: store.onCharts.of(at, market, go) })}
                  w={rect.w}
                  h={Math.max(0, rect.h - 33)}
                  chosen={box.chosen ?? part.first}
                  choose={(next) =>
                    store.set1(
                      at,
                      { chosen: next },
                      (chart && changed(box.chosen, next)) || 'Setting',
                      // A number that is turned up and down is one step. Every press of its own is one too.
                      !chart || tuned(box.chosen, next) ? 'choose:' + id : undefined,
                    )
                  }
                />
                {box.kind === 'chart' && shown && (
                  <PreviewCanvas id={id} current={market} chosen={box.chosen as Partial<ChartChoice> | undefined} />
                )}
              </>
            ) : (
              <section className="chart panel" data-market={waits ? undefined : market}>
                {shown && !ready && box.link === 0 && box.market && <FirstCandles market={box.market} chosen={box.chosen} />}
              </section>
            )}
          </Guard>
        </Shell.Provider>
        {question}
      </FrameContext.Provider>
    </Activity>
  );
});
/** Candles that hold the trade from its first fill: about eighty of them. */
const stepFor = (since: number | null) => {
  if (!since) return null;
  const bar = (Date.now() - since) / 80;
  return (
    (
      [
        ['1m', 6e4],
        ['5m', 3e5],
        ['15m', 9e5],
        ['1h', 36e5],
        ['4h', 144e5],
        ['1d', 864e5],
      ] as const
    ).find(([, ms]) => ms >= bar)?.[0] ?? '1w'
  );
};
export function useToTrade() {
  const { store } = useBench(),
    p = usePlug(),
    shell = useUnasked();
  return (m: string) => {
    const turned = store.read().turned;
    if (turned?.to === m) {
      const from = store.back1();
      if (from) shell.go('desk', from);
      return;
    }
    store.turn(m, shell.market, stepFor(val(p.positions.read())?.find((x) => x.market === m)?.openedAt ?? null));
    shell.go('desk', m);
  };
}
function Slot({
  id,
  kind,
  rect,
  shown,
  comes,
  full,
  host,
  goes,
}: {
  id: Id;
  kind: string;
  rect: Rect;
  shown: boolean;
  comes: boolean;
  full: boolean;
  host: HTMLElement;
  /** The whole desk goes, and not only this box. */
  goes: { readonly all: boolean };
}) {
  const { hand } = useBench(),
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    // A desk that comes back finds everything in its place. Put there once more, all of it would be styled anew and lose how far it was scrolled.
    if (host.parentElement !== el) el.append(host);
    hand.slots.set(id, el);
    return () => {
      hand.slots.delete(id);
      // What a box showed fades only where the desk stays. For one that goes as a whole nobody asks how far each list was scrolled: that lays the page out.
      hand.glide.drop(id, el, goes.all ? host.ownerDocument.createElement('div') : host);
    };
  }, [host, hand, id, goes]);
  // The four numbers are the place; the object around them is new at every draw.
  const { x, y, w, h } = rect;
  useLayoutEffect(() => {
    hand.glide.put(id, ref.current!, kind, shown ? { x, y, w, h } : null);
  }, [hand, id, kind, x, y, w, h, shown]);
  return <div className={'box' + (full ? ' fills' : '')} data-box={id} data-comes={comes ? '' : undefined} ref={ref} hidden={!shown} />;
}
/** A box in a window of its own. It comes home when that window closes. */
function Away({ id, host, sized }: { id: Id; host: HTMLElement; sized: (id: Id, w: number, h: number) => void }) {
  const { store, windows, homes } = useBench(),
    { market } = useShell(),
    title = useSome((n) => {
      const b = n.away[id],
        part = partOf(b?.kind ?? '');
      return (part?.market ? base(marketOf(b, n, market)) + ' · ' : '') + (part?.name ?? '');
    });
  useEffect(() => {
    const win = windows.get(id);
    if (win && !win.closed) win.document.title = title;
  }, [title, windows, id]);
  useLayoutEffect(() => {
    const win = windows.get(id);
    if (!win || win.closed) {
      store.home(id);
      return;
    }
    win.document.querySelector('.deskWindow')?.append(host);
    const size = () => {
      const room = roomOf(win);
      sized(id, room.w - 8, room.h - 8);
    };
    const home = () => {
      if (!homes.delete(id)) return;
      if (host.ownerDocument !== document) document.adoptNode(host);
      windows.delete(id);
      store.home(id);
      if (!win.closed) win.close();
    };
    homes.set(id, home);
    size();
    win.addEventListener('resize', size);
    win.addEventListener('pagehide', home);
    window.addEventListener('pagehide', home);
    return () => {
      win.removeEventListener('resize', size);
      win.removeEventListener('pagehide', home);
      window.removeEventListener('pagehide', home);
    };
  }, [host, id, store, windows, homes, sized]);
  const win = windows.get(id);
  return win && !win.closed ? <KeysThere win={win} /> : null;
}

/** The extra of round one: the same desk with what is open beside it. */
export function Bolder({ on }: { on: boolean }) {
  const { store } = useBench(),
    was = useRef(on);
  useEffect(() => {
    if (on !== was.current) {
      was.current = on;
      store.open(on ? 'open' : 'trading');
    }
  }, [on, store]);
  return null;
}
/** Where each box stands. The look decides how small a box may be, which `store.know` answers: a new look is a new answer. */
const standIn = (_look: ReturnType<typeof useFinish>, store: Store, desk: Now['desk'], area: Now['area']) =>
  stand(desk.tree, { x: 0, y: 0, ...area }, store.know);
export function Desk() {
  const bench = useBench(),
    { store, hand } = bench,
    now = useDesk(),
    { market } = useShell(),
    lent = !!usePlug().borrowed;
  const ref = useRef<HTMLElement>(null),
    layer = useRef<HTMLDivElement>(null),
    { w, h } = useBox(ref, now.area);
  const hosts = useRef(new Map<string, HTMLElement>()),
    settled = useRef('');
  const [sizes, size] = useState<Record<Id, { w: number; h: number }>>({});
  const sized = useRef((id: Id, w: number, h: number) => size((s) => ({ ...s, [id]: { w, h } }))).current;
  useLayoutEffect(() => {
    store.measure(w, h);
  }, [store, w, h]);
  // React ends the effects of a parent before those of what stands in it, so every box can ask this as it goes.
  const goes = useRef({ all: false, back: false }).current;
  useLayoutEffect(() => {
    goes.all = false;
    goes.back = true;
    return () => void (goes.all = true);
  }, [goes]);
  useLayoutEffect(() => {
    hand.root = ref.current;
    hand.layer = layer.current;
  }, [hand]);
  useKeys(bench, ref);
  const toCome = useListsLater();
  const look = useFinish();
  const { desk, area } = now,
    rects = useMemo(() => standIn(look, store, desk, area), [look, store, desk, area]);
  const all = useMemo(() => groups(desk.tree), [desk]);
  const saidOn = useMemo(() => {
    const isChart = (id: Id) => desk.boxes[id]?.kind === 'chart',
      whole = now.full && isChart(now.full) ? [{ x: 0, y: 0, ...area }] : [];
    return saidAt(now.full ? whole : all.filter((g) => isChart(g.on)).map((g) => rects.groups.get(g.g)!), area);
  }, [now.full, desk, all, rects, area]);
  const marked = useMemo(() => marks([...Object.values(desk.boxes), ...Object.values(now.away)]), [desk, now.away]);
  // A box out there and one here may have the same name: every desk has a first chart. The one out there keeps its place in React.
  const keyOf = (id: Id) => store.panelKey(id, now);
  const host = (id: Id) => {
    const key = keyOf(id);
    let el = hosts.current.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = 'boxHost';
      hosts.current.set(key, el);
    }
    return el;
  };
  // A desk that is built behind Home has no layout effects yet, so its boxes stood empty and all they hold was laid out on the first way there.
  useInsertionEffect(() =>
    whenLaidOut((room, size) => {
      if (ref.current || !w) return;
      const slots = new Map([...room.querySelectorAll<HTMLElement>('.boxes > .box')].map((el) => [el.dataset.box, el]));
      for (const g of all)
        for (const id of g.tabs) {
          const slot = slots.get(id);
          slot?.append(host(id));
          if (slot && g.on === id) place(slot, rects.groups.get(g.g)!, size);
        }
    }),
  );
  // Only a change of the desk glides. A window that changes its size doesn't.
  const stood = area.w + 'x' + area.h,
    gliding = settled.current === stood;
  useEffect(() => {
    if (w) settled.current = stood;
  }, [stood, w]);
  // Nor does a desk that the account brings, or what goes to a window of its own, stands there or comes home.
  const last = useRef({ now, brought: store.brought }),
    { away } = now;
  useLayoutEffect(() => {
    const was = last.current.now,
      byHand = last.current.brought === store.brought;
    last.current = { now, brought: store.brought };
    const root = ref.current!,
      here = root.ownerDocument === document;
    // Nor one that somebody comes back to: nothing on it changed place, but every box had said goodbye as it was left.
    hand.glide.go(root, here && byHand && was.away === away, !gliding || goes.back);
    goes.back = false;
  });
  useEffect(() => hand.glide.listen(ref.current!.ownerDocument.defaultView ?? window), [hand]);
  useLayoutEffect(() => {
    store.face(market, lent);
  }, [store, market, lent]);
  // Undo can bring a box back that still stands in its window: then that window has done its work.
  useEffect(() => {
    for (const id in now.away) if (desk.boxes[id] && store.camefrom(id)) bench.homes.get(id)?.();
  }, [now.away, desk, store, bench]);
  const press = (e: Press) => {
    const t = e.target as Element,
      slot = t.closest<HTMLElement>('[data-box]');
    if (!slot || e.button !== 0) return;
    const id = slot.dataset.box!,
      g = all.find((x) => x.tabs.includes(id)),
      tab = t.closest<HTMLElement>('[data-tab]');
    if (!g || now.full) return;
    if (tab) {
      const one = tab.dataset.tab!;
      hand.drag(e.nativeEvent, { ids: [one], name: tab.querySelector('span')?.textContent ?? '' });
      return;
    }
    if (!t.closest('.head,.tools,.strip') || t.closest('button,select,input,label,[popover]')) return;
    hand.drag(e.nativeEvent, { ids: g.tabs, name: partOf(desk.boxes[g.on]!.kind)?.name ?? '' });
  };
  return (
    <main
      ref={ref}
      className={'desk boxes' + (now.full ? ' full' : '') + (now.said && !saidOn ? ' saysOnRows' : '')}
      data-width={now.width}
      onPointerDown={press}
      onDoubleClick={(e) => {
        const t = e.target as Element;
        if (t.closest('.head,.tools,.strip') && !t.closest('button,select,input,label'))
          store.fill(t.closest<HTMLElement>('[data-box]')!.dataset.box!);
      }}
    >
      {w > 0 && (
        <>
          {all.flatMap((g) =>
            g.tabs.map((id) => {
              const fills = now.full === id;
              return (
                <Slot
                  key={keyOf(id)}
                  id={id}
                  kind={desk.boxes[id]!.kind}
                  host={host(id)}
                  goes={goes}
                  full={fills}
                  shown={now.full ? fills : g.on === id}
                  comes={toCome && !FIRST.has(desk.boxes[id]!.kind)}
                  rect={fills ? { x: 0, y: 0, w: area.w, h: area.h } : rects.groups.get(g.g)!}
                />
              );
            }),
          )}
          {[...ids(desk.tree), ...Object.keys(now.away).map((id) => '@' + id)]
            .map((at) => ({ at, key: keyOf(at) }))
            .sort((a, b) => (a.key < b.key ? -1 : 1))
            .map(({ at, key }) => {
              const out = at[0] === '@',
                id = out ? at.slice(1) : at,
                b = boxOf(now, at)!,
                g = out ? null : all.find((x) => x.tabs.includes(id))!;
              return createPortal(
                <Content
                  id={id}
                  at={at}
                  seat={store.seat(key)}
                  box={b}
                  g={g}
                  marked={marked(b)}
                  shown={!g || (now.full ? now.full === id : g.on === id)}
                  comes={toCome && !FIRST.has(b.kind)}
                  rect={g ? (now.full === id ? area : rects.groups.get(g.g)!) : (sizes[id] ?? { w: 600, h: 400 })}
                />,
                host(at),
                key,
              );
            })}
          {Object.keys(now.away).map((id) => (
            <Away key={id} id={id} host={host('@' + id)} sized={sized} />
          ))}
          {!now.full &&
            rects.edges.map(
              (e) =>
                e.back + e.on > 0 && (
                  <div
                    key={e.path + '/' + e.i}
                    className={'edge ' + e.dir}
                    data-edge={e.path + '/' + e.i}
                    role="separator"
                    aria-orientation={e.dir === 'row' ? 'vertical' : 'horizontal'}
                    aria-label="Resize panels"
                    style={{ left: e.rect.x, top: e.rect.y, width: e.rect.w, height: e.rect.h }}
                    onPointerDown={(p) => {
                      p.stopPropagation();
                      hand.pull(p.nativeEvent, e.path, e.i, p.currentTarget);
                    }}
                    onDoubleClick={() => store.even(e.path, e.i)}
                  />
                ),
            )}
        </>
      )}
      <div className="handLayer" ref={layer} aria-hidden />
      <Said at={saidOn} />
    </main>
  );
}
/** One line about what just happened, with the way back beside it. */
function Said({ at }: { at: ReturnType<typeof saidAt> }) {
  const { store } = useBench(),
    said = useSome((n) => n.said);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => store.hush(said.n), said.back ? 7000 : 5200);
    return () => clearTimeout(t);
  }, [said, store]);
  return (
    <div className="deskSaid" role="status" style={at ?? undefined}>
      {said && (
        <div key={said.n}>
          <span>{said.words}</span>
          {said.back && (
            <button onClick={store.undo}>
              Undo <kbd>{keys('alt Z')}</kbd>
            </button>
          )}
          <Tool name="close" size={12} label="Dismiss" click={() => store.hush(said.n)} />
        </div>
      )}
    </div>
  );
}
export { Icon, type Link };
