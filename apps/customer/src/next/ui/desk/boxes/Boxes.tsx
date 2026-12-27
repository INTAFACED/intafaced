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
import { FrameContext, type Part } from '../parts';
import views from '../parts/index';
import { Strip } from '../parts/Markets';
import { madeOf, useBox } from '../chart';
import { type Box, kinds, type Link } from './desks';
import { KINDS } from './kinds';
import { type Group, groups, type Id, ids, type Rect, stand } from './layout';
import { glide, Hand } from './hand';
import { place } from './place';
import { roomOf } from '../../../base/size';
import { boxOf, type Now, Store } from './store';
import { BoxMenu, Mark } from './BoxMenu';
import { Pop } from './Pop';
import { useKeys } from './keys';
import { useWaits } from '../waits';
import './boxes.css';
import './narrow.css';
import { DeskSeat, DeskSize } from '../../../base/desk-entry';
import { keys } from '../../../base/keys';
import { nextFrame } from '../../../base/windows';
import { opensAhead } from '../../../../data/page-away';
import { useAskAtHand } from '../../../base/ask-ahead';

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
export function Bench({ children, bolder }: { children: ReactNode; bolder?: boolean }) {
  const p = usePlug(),
    came = useContext(DeskSeat),
    size = useContext(DeskSize),
    seat = p.borrowed ? null : came;
  const initialOn = useRef(bolder ? 'open' : undefined),
    opens = useRef(size);
  const bench = useMemo<Bench>(() => {
    const top = () => {
      const all = val(p.markets.read()),
        quotes = val(p.quotes.read());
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
    const make = (store: Store): Bench => ({
      store,
      hand: new Hand(store),
      windows: new Map(),
      homes: new Map(),
      room: () => {},
      second: (on) => make(new Store(kinds, kept, undefined, top, { desks: store.read().desks, on })),
    });
    const room = typeof window !== 'undefined' ? roomOf(window, opens.current ?? undefined) : null;
    const initialArea =
      room && room.w > 8 && room.h > 62
        ? { w: Math.max(300, Math.round(room.w - 8)), h: Math.max(200, Math.round(room.h - 62)) }
        : undefined;
    return make(
      new Store(
        kinds,
        kept,
        val(p.kept?.<unknown>('desk:my-layouts', null).read() ?? { is: 'loading' }),
        top,
        undefined,
        seat?.desk ?? initialOn.current,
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
  }, [p, seat]);
  // The small charts are drawn one picture after the rest and would ask for their candles only then. They stood last, in a wide window half a second.
  const { market } = useShell();
  useAskAtHand(p, () =>
    bench.store
      .soon(market)
      .map((b) => p.candles(b.market, madeOf({ ...(partOf('chart')!.first as ChartChoice), ...(b.chosen as object) }.step))),
  );
  useEffect(() => bench.store.listen(), [bench]);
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
  return <BenchContext.Provider value={bench}>{children}</BenchContext.Provider>;
}
/** The market a box shows, worked out through its link. */
export const marketOf = (b: Box | undefined, n: Now, main: string) =>
  !b || b.link === 1 ? main : b.link === 0 ? (b.market ?? main) : (n.desks.links[b.link] ?? main);

class Guard extends Component<{ name: string; close: () => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  private last = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError() {
    return { broken: true };
  }
  /** The first time it starts again by itself; when that doesn't last a minute, a person decides. */
  override componentDidCatch() {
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
    waits = useWaits();
  return s.is === 'known' && (kind === 'positions' || kind === 'orders') ? (
    <small>{s.value.length + (kind === 'orders' ? waits.length : 0)}</small>
  ) : null;
}
export function useName(id: Id) {
  const { market } = useShell();
  return useSome((n) => {
    const b = boxOf(n, id),
      part = partOf(b?.kind ?? '');
    if (b?.kind === 'chart' && Object.values(n.desk.boxes).filter((x) => x.kind === 'chart').length > 1) {
      const step = (b.chosen as { step?: string } | undefined)?.step;
      return base(marketOf(b, n, market)) + (step ? ' ' + step : '');
    }
    return part?.name ?? 'Box';
  });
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
/** One row of tabs, as `fitRows` measures it. */
interface Row {
  row: HTMLElement;
  more: HTMLElement;
  tabs: readonly HTMLElement[];
  tell: (out: readonly Id[]) => void;
  /** Every width in its head as its last measuring left them. */
  left?: string;
}
/** Read when nothing waits to be laid out, this costs nothing. */
const widthsIn = ({ row, more, tabs }: Row) =>
  [row.parentElement!, ...row.parentElement!.children, more, ...tabs].map((el) => el.getBoundingClientRect().width).join();
/**
 * Which tabs fit, for all of these rows at once: what is written for every row is written before the first one is read, so the page is laid out for
 * all of them together and not for each.
 */
function fitRows(rows: readonly Row[]) {
  for (const { more, tabs } of rows) {
    for (const t of tabs) t.hidden = false;
    more.hidden = true;
  }
  const outs = new Map<Row, readonly Id[]>(rows.map((r) => [r, []]));
  let tight = rows.filter(({ row }) => row.scrollWidth > row.clientWidth + 1);
  // The number in the menu's button can make it wider, and then a tab less fits: those rows go once more.
  for (let turn = 0; turn < 3; turn++) {
    for (const { more, tabs } of tight) {
      for (const t of tabs) t.hidden = false;
      more.hidden = false;
    }
    const sums = tight.map((r) => {
      const { row, more, tabs } = r,
        gap = parseFloat(getComputedStyle(row).columnGap) || 0,
        wide = new Map(tabs.map((t) => [t, t.offsetWidth + gap])),
        front = tabs.find((t) => t.classList.contains('active')),
        button = more.offsetWidth,
        out: Id[] = [];
      let room = row.clientWidth - button - (front ? wide.get(front)! : 0),
        full = false;
      for (const t of tabs) {
        if (t === front) continue;
        full ||= wide.get(t)! > room;
        if (full) out.push(t.dataset.tab!);
        else room -= wide.get(t)!;
      }
      return { r, button, out };
    });
    for (const { r, out } of sums) {
      for (const t of r.tabs) t.hidden = out.includes(t.dataset.tab!);
      outs.set(r, out);
    }
    // The number stands in the same picture as the tabs it counts.
    flushSync(() => outs.forEach((out, r) => r.tell(out)));
    tight = sums.filter(({ r, button }) => r.more.offsetWidth !== button).map(({ r }) => r);
    if (!tight.length) break;
  }
  for (const r of rows) r.left = widthsIn(r);
}
/** One eye for all rows of a window. It looks after the browser laid the page out and before it paints, also the first time. */
class Eye {
  private readonly rows = new Map<Element, Row>();
  private readonly eye: ResizeObserver;
  constructor(win: Window & typeof globalThis) {
    this.eye = new win.ResizeObserver((seen) => {
      const rows = new Set(seen.flatMap(({ target }) => this.rows.get(target) ?? []));
      // Hiding a tab changes sizes too. Whoever stands as the last measuring left it isn't measured again.
      const moved = [...rows].filter((r) => r.left === undefined || r.left !== widthsIn(r));
      if (moved.length) fitRows(moved);
    });
  }
  watch(r: Row) {
    const all = [r.row, r.row.parentElement!, ...r.tabs];
    for (const el of all) {
      this.rows.set(el, r);
      this.eye.observe(el);
    }
    // Before somebody sees the page no observer reports.
    const ahead = opensAhead() ? nextFrame(() => fitRows([r])) : undefined;
    return () => {
      ahead?.();
      for (const el of all) {
        this.rows.delete(el);
        this.eye.unobserve(el);
      }
    };
  }
}
const eyes = new WeakMap<Window, Eye>();
/** The tabs that can be read whole. The others stand in a menu that says how many they are. */
function TabRow({ g }: { g: Group }) {
  const { store } = useBench(),
    ref = useRef<HTMLDivElement>(null),
    [rest, setRest] = useState<readonly Id[]>([]);
  useLayoutEffect(() => {
    const row = ref.current!,
      win = row.ownerDocument.defaultView ?? window;
    let eye = eyes.get(win);
    if (!eye) eyes.set(win, (eye = new Eye(win)));
    return eye.watch({
      row,
      more: row.querySelector<HTMLElement>('[data-rest]')!,
      tabs: [...row.querySelectorAll<HTMLElement>('[data-tab]')],
      tell: (out) => setRest((was) => (was.join() === out.join() ? was : out)),
    });
  }, [g]);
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
          store.show(to);
          requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-tab="${to}"]`)?.focus());
        }}
      >
        {g.tabs.map((id) => (
          <Tab key={id} id={id} g={g} />
        ))}
      </div>
      {/* Hidden from the start and for React always: `fitRows` alone shows it. */}
      <Pop kind="tabRest" hidden label={`${rest.length} more`} data-rest="" face={`+${rest.length}`}>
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

/** What stands in a box. It never moves in React, so it keeps its state wherever its box goes, also into another window. */
const Content = memo(function Content({
  id,
  at,
  box,
  g,
  rect,
  shown,
  many,
}: {
  id: Id;
  /** The same id, with `@` when it stands in its own window. */ at: Id;
  box: Box;
  g: Group | null;
  rect: { w: number; h: number };
  shown: boolean;
  many: boolean;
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
  const frame = useMemo(
    () => ({
      tabs: tabs ? <TabRow g={g} /> : null,
      mark: (many || at !== id) && part?.market ? <Mark id={at} /> : null,
      menu: <BoxMenu id={at} />,
    }),
    [tabs, g, many, part, at, id],
  );
  const here = useMemo(
    () => ({
      ...shell,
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
    [shell, box.link, id, full, store, hand],
  );
  const toTrade = useToTrade();
  if (!part || !seen.current) return null;
  const View = part.view;
  // One press on a position turns the desk to that trade; the same press again brings back what stood there.
  const go = (m: string) => {
    if (box.kind === 'positions') toTrade(m);
    else if (box.link === 1) shell.go('desk', m);
    else store.market(at, m);
  };
  return (
    <Activity mode={shown ? 'visible' : 'hidden'}>
      <FrameContext.Provider value={frame}>
        <Shell.Provider value={here}>
          <Guard name={name} close={() => store.close([id], name)}>
            {ready && !waits ? (
              <>
                <View
                  id={id}
                  market={market}
                  show={go}
                  w={rect.w}
                  h={Math.max(0, rect.h - 33)}
                  chosen={box.chosen ?? part.first}
                  choose={(next) => store.set1(at, { chosen: next }, 'Setting', 'choose:' + id)}
                />
                {box.kind === 'chart' && shown && (
                  <PreviewCanvas id={id} current={market} chosen={box.chosen as Partial<ChartChoice> | undefined} />
                )}
              </>
            ) : (
              <section className="chart panel" data-market={waits ? undefined : market} />
            )}
          </Guard>
        </Shell.Provider>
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
    shell = useShell();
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
  rect,
  shown,
  full,
  host,
  gliding,
}: {
  id: Id;
  rect: Rect;
  shown: boolean;
  full: boolean;
  host: HTMLElement;
  gliding: boolean;
}) {
  const { hand } = useBench(),
    ref = useRef<HTMLDivElement>(null),
    was = useRef<Rect | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.append(host);
    hand.slots.set(id, el);
    return () => {
      hand.slots.delete(id);
    };
  }, [host, hand, id]);
  // The four numbers are the place; the object around them is new at every draw.
  const { x, y, w, h } = rect;
  useLayoutEffect(() => {
    const el = ref.current!,
      old = was.current,
      rect = { x, y, w, h };
    place(el, rect);
    if (gliding && shown && (!old || old.x !== rect.x || old.y !== rect.y || old.w !== rect.w || old.h !== rect.h)) {
      if (old) glide(el, old, rect);
      else if (was.current === null) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    }
    was.current = shown ? rect : null;
  }, [x, y, w, h, shown, gliding]);
  return <div className={'box' + (full ? ' fills' : '')} data-box={id} ref={ref} hidden={!shown} />;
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
  return null;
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
  useLayoutEffect(() => {
    hand.root = ref.current;
    hand.layer = layer.current;
  }, [hand]);
  useKeys(bench, ref);
  const look = useFinish();
  const { desk, area } = now,
    rects = useMemo(() => standIn(look, store, desk, area), [look, store, desk, area]);
  const all = useMemo(() => groups(desk.tree), [desk]);
  const live = [...Object.values(desk.boxes), ...Object.values(now.away)].filter((b) => partOf(b.kind)?.market);
  const many = new Set(live.map((b) => b.link || 'own')).size > 1 || live.some((b) => b.link === 0);
  // A box out there and one here may have the same name: every desk has a first chart. The one out there keeps its place in React.
  const keyOf = (id: Id) =>
    id[0] === '@' ? id.slice(1) + ':' + now.away[id.slice(1)]!.kind : (now.away[id] ? '~' : '') + id + ':' + desk.boxes[id]!.kind;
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
  // Only a change of the desk glides. A window that changes its size doesn't.
  const stood = area.w + 'x' + area.h,
    gliding = settled.current === stood;
  useEffect(() => {
    if (w) settled.current = stood;
  }, [stood, w]);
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
      className={'desk boxes' + (now.full ? ' full' : '')}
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
                  key={id}
                  id={id}
                  host={host(id)}
                  gliding={gliding}
                  full={fills}
                  shown={now.full ? fills : g.on === id}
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
                  box={b}
                  g={g}
                  many={many}
                  shown={!g || (now.full ? now.full === id : g.on === id)}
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
      <Said />
    </main>
  );
}
/** One line about what just happened, with the way back beside it. */
function Said() {
  const { store } = useBench(),
    said = useSome((n) => n.said);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => store.hush(said.n), said.back ? 7000 : 5200);
    return () => clearTimeout(t);
  }, [said, store]);
  return (
    <div className="deskSaid" role="status">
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
