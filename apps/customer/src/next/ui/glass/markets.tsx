/** Markets: what is moving, and is it unusual? One picture answers that, the list under it holds every figure, and the one you picked stands beside them. */
import { dayIn } from '../../base/day.ts';
import { median, neg, toPixel } from '../../base/dec.ts';
import { afterNextPicture } from '../../base/free.ts';
import { lastPress } from '../../base/last-press.ts';
import { leadsAtOnce } from '../../base/press.ts';
import {
  memo,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { usePart } from '../../base/use-live.ts';
import type { Market } from '../../plug.ts';
import type { Asset, Figures, PathPoint, Paths } from '../../plug/markets.ts';
import { Guard } from '../columns/guard.tsx';
import { Why, useWhy } from '../columns/state.tsx';
import { Face, HouseIs, Moved, Price, day as date, useKnown, useMarket, usePlug, useSize } from '../columns/kit.tsx';
import { cash, pct, priced, tone } from '../columns/figure.ts';
import { known, largest, type Page } from '../columns/trail.ts';
import { comparedIn } from './way-back.ts';
import { Beside, LEAST } from './markets-beside.tsx';
import { Field, type Dot } from './markets-field.tsx';
import { follows } from './markets-together.ts';
import { Lens } from './parts.tsx';
import { Pane } from './pool.tsx';
import { Small } from './small.tsx';
import { Dock, coinIn, brief, type RoomProps } from './stage.tsx';
import { useKept, useOn } from '../columns/kept.ts';
import './markets.css';

type Group = Market['group'] | 'all' | 'mine';
const GROUPS: readonly (readonly [Group, string])[] = [
  ['all', 'All'],
  ['crypto', 'Coins'],
  ['stock', 'Shares'],
  ['index', 'Indexes'],
  ['metal', 'Metals'],
  ['commodity', 'Raw materials'],
  ['currency', 'Currencies'],
  ['mine', 'Yours'],
];
type Key =
  | 'line'
  | 'price'
  | 'day'
  | 'times'
  | 'week'
  | 'month'
  | 'range'
  | 'volume'
  | 'quarter'
  | 'usual'
  | 'top'
  | 'like'
  | 'carry'
  | 'interest'
  | 'listed';
/** `w`: the least it needs. `of`: what it is sorted by, the largest first. */
interface Column {
  k: Key;
  w: number;
  word: string;
  tells: string;
  of: ((f: Figures) => number | null) | null;
}
const num = (v: string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const COLUMNS: readonly Column[] = [
  { k: 'line', w: 60, word: 'Its day', tells: 'The last 24 hours', of: null },
  { k: 'price', w: 74, word: 'Price', tells: 'The price of now', of: null },
  { k: 'day', w: 58, word: '24h', tells: 'How far it moved in 24 hours. NY: since New York closed', of: (f) => num(dayIn(f).move) },
  {
    k: 'times',
    w: 58,
    word: '× usual',
    tells: 'How many times as far as on a usual day. NY: since New York closed',
    of: (f) => num(f.times),
  },
  { k: 'week', w: 56, word: 'Week', tells: 'How far it moved in 7 days', of: (f) => num(f.week) },
  { k: 'month', w: 56, word: 'Month', tells: 'How far it moved in 30 days', of: (f) => num(f.month) },
  { k: 'quarter', w: 60, word: '3 months', tells: 'How far it moved in 90 days', of: (f) => num(f.quarter) },
  {
    k: 'range',
    w: 96,
    word: 'In its month',
    tells: 'Where the price stands between the lowest and the highest close of 30 days',
    of: null,
  },
  {
    k: 'top',
    w: 66,
    word: 'From high',
    tells: 'How far it stands below the highest price it ever had here',
    of: (f) => (f.top ? Number(f.top.below) : null),
  },
  { k: 'usual', w: 60, word: 'Median daily move', tells: 'Half of its days move less than this', of: (f) => num(f.usual) },
  {
    k: 'like',
    w: 66,
    word: 'Like Bitcoin',
    tells: 'How often it goes the same way as Bitcoin: 100 is always, 0 is by chance',
    of: (f) => num(f.like),
  },
  {
    k: 'carry',
    w: 82,
    word: '$1,000 a day',
    tells: 'What a long of $1,000 pays, or gets, for one day',
    of: (f) => (f.carry === null ? null : -toPixel(f.carry)),
  },
  { k: 'interest', w: 66, word: 'Held open', tells: 'What all open trades in it are worth', of: (f) => num(f.interest) },
  { k: 'volume', w: 62, word: '24h volume', tells: 'What was traded in 24 hours', of: (f) => num(f.volume) },
  { k: 'listed', w: 62, word: 'Here since', tells: 'Since when it trades here', of: (f) => f.listed },
];
interface Sort {
  k: Key;
  up: boolean;
}
/** Until a person chooses a sort, the markets they follow stand above the others. A chosen one, this one too, holds for the whole list. */
const UNCHOSEN: Sort = { k: 'volume', up: false };
/** What goes first when the list is narrow. */
const ORDER: readonly Key[] = [
  'price',
  'day',
  'times',
  'volume',
  'line',
  'week',
  'month',
  'range',
  'quarter',
  'top',
  'usual',
  'carry',
  'like',
  'interest',
  'listed',
];
const NAME = 132,
  /** Beside the price alone: a list of names without one says little. */ SHORT = 76,
  GAP = 12;
const fits = (w: number): readonly Column[] => {
  let left = w - 36 - 14 - 18 - 2 * GAP - NAME;
  const take = new Set<Key>();
  for (const k of ORDER) {
    const c = COLUMNS.find((x) => x.k === k)!;
    left -= c.w + GAP;
    if (left < (k === 'price' ? SHORT - NAME : 0)) break;
    take.add(k);
  }
  return COLUMNS.filter((c) => take.has(c.k));
};

export function MarketsRoom({ trail, back, shut, ahead }: RoomProps): JSX.Element {
  const plug = usePlug(),
    house = useContext(HouseIs),
    was = useRef<string | null>(null),
    first = trail[0];
  let on: string | null = null;
  for (let i = trail.length - 1; i >= 0 && !on; i--) on = coinIn(plug, trail[i]);
  // The one that stands at the right stays marked in the picture and the list, also while something is done with it.
  const before = was.current ?? (known(plug.daily?.assets.read())?.length ? largest(plug) : null);
  on ??= before;
  // One that was chosen from a comparison is only looked at: the way back leads to the one that stood here before it.
  const looks = comparedIn(trail) !== null;
  was.current = looks ? before : on;
  const shown: readonly Page[] = trail.length ? trail : [{ k: 'coin', id: on ?? largest(plug) }];
  const pick = useCallback((id: string) => house.open('home', 0, '', { k: 'coin', id }), [house]),
    still = trail.length < 2 && (!first || first.k === 'coin');
  // Mount the right-hand coin chart/stats dock one frame after the market list so Frame 1 paints immediately with identical pane geometry.
  const [dockReady, setDockReady] = useState(() => trail.length > 0 || !!ahead);
  useEffect(() => {
    if (dockReady) return;
    const raf = requestAnimationFrame(() => startTransition(() => setDockReady(true)));
    return () => cancelAnimationFrame(raf);
  }, [dockReady]);
  const showDock = dockReady || trail.length > 0;
  return (
    <div className="split markets">
      <Guard>
        <Overview on={on} looks={looks} pick={pick} walk={still} />
      </Guard>
      <Dock trail={shown} back={back} shut={shut} wait={!showDock} />
    </div>
  );
}

interface HoverBus {
  get(): string | null;
  set(id: string | null): void;
  watch(fn: () => void): () => void;
}
function makeHoverBus(): HoverBus {
  let current: string | null = null;
  const subs = new Set<() => void>();
  return {
    get: () => current,
    set(id) {
      if (id === current) return;
      current = id;
      for (const fn of subs) fn();
    },
    watch(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}
function HoveredField({
  bus,
  dots,
  on,
  pick,
  paths,
}: {
  bus: HoverBus;
  dots: readonly Dot[];
  on: string | null;
  pick(id: string): void;
  paths: Paths | null;
}): JSX.Element {
  const over = useSyncExternalStore(bus.watch, bus.get);
  return <Field dots={dots} on={on} over={over} hover={bus.set} pick={pick} paths={paths} />;
}

function HoveredBeside({
  bus,
  of,
  paths,
  on,
  pick,
}: {
  bus: HoverBus;
  of: readonly Asset[];
  paths: Paths;
  on: string | null;
  pick(id: string): void;
}): JSX.Element {
  const over = useSyncExternalStore(bus.watch, bus.get);
  return <Beside of={of} paths={paths} on={on} over={over} hover={bus.set} pick={pick} />;
}

/** The order is made again every 15 seconds at most, so that no line jumps away under the hand. */
function Overview({ on, looks, pick, walk }: { on: string | null; looks: boolean; pick(id: string): void; walk: boolean }): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.daily?.assets),
    board = useKnown(plug.daily?.board),
    paths = useKnown(plug.daily?.paths?.('1D')),
    list = useKnown(plug.watchlist),
    lists = useKnown(plug.daily?.lists),
    moved = useKnown(plug.daily?.moved());
  const why = useWhy('The market', plug.daily?.assets, plug.daily?.board),
    whyList = useWhy('Your list', plug.watchlist),
    [group, show] = useState<Group>('all'),
    [sort, by] = useState(UNCHOSEN),
    [hoverBus] = useState(makeHoverBus),
    /** "Yours" is shown, and what they follow isn't known: whatever stands there is not all of it. */
    listUnread = group === 'mine' && !list;
  const has = usePart(plug.holdings, (h) => h.map((x) => x.asset).join()),
    open = usePart(plug.positions, (p) => p.map((x) => x.market).join()),
    own = `${known(has) ?? ''}|${known(open) ?? ''}`;
  const mine = useMemo(() => {
    const [h = '', p = ''] = own.split('|'),
      hs = new Set(h.split(',')),
      ps = new Set(p.split(','));
    return new Set(
      (all ?? []).filter((a) => (hs.has(a.symbol) && a.symbol !== 'USDC') || a.markets.some((m) => ps.has(m))).map((a) => a.id),
    );
  }, [own, all]);
  // Only "Yours" is made of what they follow. For the others a star would lay the whole picture anew, which is most of the work of that press.
  const followed = group === 'mine' ? list : null;
  const inside = useCallback(
    (a: Asset): boolean =>
      group === 'all' || (group === 'mine' ? mine.has(a.id) || !!followed?.some((m) => a.markets.includes(m)) : a.group === group),
    [group, mine, followed],
  );
  const beat = board ? Math.floor(Date.now() / 5000) : 0,
    slow = board ? Math.floor(Date.now() / 15_000) : 0;
  const real = useKept([all, beat], () =>
    (all ?? []).filter((a) => {
      const f = board?.rows[a.id];
      return !!f?.counts && f.day !== null;
    }),
  );
  const dots = useKept<readonly Dot[]>([real, mine, inside], () =>
    real.flatMap((a) => {
      const f = board!.rows[a.id]!,
        { move, closed } = dayIn(f);
      return f.times === null
        ? []
        : [
            {
              a,
              day: Number(move),
              closed,
              day24: Number(f.day),
              times: Number(f.times),
              volume: toPixel(f.volume ?? '0'),
              usual: f.usual,
              mine: mine.has(a.id),
              in: inside(a),
            },
          ];
    }),
  );
  const lines = useKept([real, all, sort, slow, inside, list], () => {
    const c = COLUMNS.find((x) => x.k === sort.k)!,
      val = (a: Asset): number | null => {
        const f = board?.rows[a.id];
        return f && c.of ? c.of(f) : null;
      };
    const order = (l: readonly Asset[]): Asset[] =>
      [...l].sort((a, b) => {
        const x = val(a),
          y = val(b);
        return x === null ? (y === null ? 0 : 1) : y === null ? -1 : sort.up ? x - y : y - x;
      });
    const follow = (list ?? [])
        .flatMap((m) => (all ?? []).find((a) => a.markets.includes(m)) ?? [])
        .filter((a, i, l) => l.indexOf(a) === i && inside(a)),
      rest = (real.length ? real : (all ?? [])).filter((a) => inside(a) && !follow.includes(a));
    const most = order(rest).slice(0, 220),
      stars: ReadonlySet<string> = new Set(follow.map((a) => a.id));
    if (sort === UNCHOSEN) return { stars, follow: order(follow), rest: most };
    // Taken from `all`, so that a star lifts nothing among the ones without a figure either.
    const shown = new Set([...follow, ...most]);
    return { stars, follow: [], rest: order((all ?? []).filter((a) => shown.has(a))) };
  });
  const walkable = useMemo(() => [...lines.follow, ...lines.rest], [lines]),
    now = useRef({ walkable, on, pick });
  now.current = { walkable, on, pick };
  // What is chosen here and what is traded at the right are always the same.
  const chosen = useRef(false),
    stood = useRef(on),
    here = (all ?? []).find((a) => a.id === on),
    held = !here || inside(here);
  const choose = (g: Group): void => {
    if (g !== group) chosen.current = true;
    show(g);
  };
  useOn([on, group, walk, held, walkable[0]?.id], () => {
    const next = follows({ due: chosen.current, free: walk, on, was: stood.current, inside: held, first: walkable[0]?.id ?? null });
    stood.current = on;
    // "Yours" still waits for their list: its first market opens once that is there.
    if (next === 'wait' || (next === null && !held && listUnread)) return;
    if (next !== null && next !== 'all') {
      // The coin and its chart are most of the work of this press, so the group is drawn first. It stays due until then: whatever is opened meanwhile leads.
      let off = false;
      afterNextPicture(() => {
        if (off) return;
        chosen.current = false;
        pick(next.open);
      });
      return () => void (off = true);
    }
    chosen.current = false;
    if (next === 'all') show('all');
  });
  // The arrows walk through the list from anywhere on the page, as long as nobody types and no form is open.
  useEffect(() => {
    if (!walk) return;
    const f = (e: KeyboardEvent): void => {
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input,textarea,[contenteditable],[role=slider],.palette')) return;
      const { walkable: l, on: id, pick: go } = now.current,
        i = l.findIndex((a) => a.id === id),
        to = l[Math.max(0, Math.min(l.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (!to) return;
      e.preventDefault();
      go(to.id);
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [walk]);
  const [said, tell] = useState(''),
    [last] = useState(lastPress);
  const first = lists?.[0]?.id,
    star = useCallback(
      (a: Asset, yes: boolean): void => {
        const id = first,
          name = a.name ?? a.symbol,
          now = plug.daily?.lists.read();
        tell(!id && now?.is === 'unknown' ? `${name}: ${now.why}` : '');
        if (!id) return;
        // The star shows the press at once. What is said of it waits for the answer, or it could be untrue.
        void last(a.id, plug.daily!.lists.change(id, yes ? { add: [a.main] } : { remove: a.markets })).then((is) => {
          if (is) tell('refused' in is ? `${name}: ${is.words}` : `${yes ? 'You follow' : 'You no longer follow'} ${name}`);
        });
      },
      [plug, first, last],
    );
  const counted = dots.filter((d) => d.in),
    far = counted.filter((d) => d.times >= 2).length,
    rose = counted.filter((d) => d.day24 > 0).length,
    fell = counted.filter((d) => d.day24 < 0).length,
    middle = useKept([dots], () => median(counted.flatMap((d) => board!.rows[d.a.id]!.day ?? []))),
    traded = group === 'all' && moved?.traded ? moved.traded : String(counted.reduce((n, d) => n + d.volume, 0));
  // While most markets have no usual day yet, a few of them say nothing about the whole market.
  const many = real.filter(inside).length,
    whole = !listUnread && counted.length > 0 && counted.length * 2 >= many;
  const groups = useMemo(
    // "Yours" goes only once their list was read and is empty, and never while it is shown.
    () =>
      GROUPS.filter(
        ([k]) => k === 'all' || (k === 'mine' ? group === k || mine.size || !list || list.length : real.some((a) => a.group === k)),
      ),
    [real, mine, list, group],
  );
  return (
    <div className="overview">
      <Pane className="whole" edge={20} label="The whole market in 24 hours">
        <header className="w-head">
          <div>
            <h1>
              {!whole
                ? 'The market in 24 hours'
                : far
                  ? `${far} of ${counted.length} move at least twice as far as usual`
                  : `A calm day: none of ${counted.length} moves twice as far as usual`}
            </h1>
            <p>
              {whole ? (
                <>
                  <b className="up">{rose}</b> rose and <b className="down">{fell}</b> fell in 24 hours. Median move <b>{pct(middle, 1)}</b>
                </>
              ) : (
                (why ??
                (listUnread ? whyList : null) ??
                (counted.length
                  ? `${counted.length} of ${many} can be compared with a usual day so far.`
                  : board?.without === 'reading'
                    ? 'Reading what a usual day is…'
                    : board?.without === 'unread'
                      ? 'What a usual day is can’t be read right now.'
                      : 'No day here can be compared with a usual one yet.'))
              )}
            </p>
          </div>
          <div className="w-sum">
            <strong data-open>{whole ? `$${brief(traded)}` : ''}</strong>
            <p>{whole ? 'traded in 24 hours' : ''}</p>
          </div>
        </header>
        <HoveredField bus={hoverBus} dots={dots} on={on} pick={pick} paths={paths} />
      </Pane>
      <Pane className="every" label="Every market">
        <header className="e-head">
          <Lens<Group> label="Which markets" of={groups} on={group} set={choose} />
          <span>
            {far && sort.k !== 'times' ? (
              <button type="button" onClick={() => by({ k: 'times', up: false })}>
                Sort by unusual
              </button>
            ) : sort.k !== 'volume' ? (
              <button type="button" onClick={() => by({ k: 'volume', up: false })}>
                Sort by traded
              </button>
            ) : null}
          </span>
        </header>
        <List
          group={group}
          lines={lines}
          sort={sort}
          by={by}
          board={board?.rows ?? null}
          paths={paths}
          on={on}
          looks={looks}
          hoverBus={hoverBus}
          pick={pick}
          star={star}
          mine={mine}
          empty={!!all && !walkable.length}
          followed={list?.length ?? null}
        />
        <p className="unseen" role="status">
          {said}
        </p>
      </Pane>
    </div>
  );
}

/** The names over the figures, and one line, in px as in `markets.css`. */
const HEADS = 28,
  ROW = 30;
function List({
  group,
  lines,
  sort,
  by,
  board,
  paths,
  on,
  looks,
  hoverBus,
  pick,
  star,
  mine,
  empty,
  followed,
}: {
  group: Group;
  /** `follow` stands above `rest`. `stars`: every one they follow, wherever it stands. */
  lines: { stars: ReadonlySet<string>; follow: readonly Asset[]; rest: readonly Asset[] };
  sort: Sort;
  by(s: Sort): void;
  board: Readonly<Record<string, Figures>> | null;
  paths: Paths | null;
  on: string | null;
  /** That one was chosen from a comparison, which they go back to: the list then stands where they left it. */
  looks: boolean;
  hoverBus: HoverBus;
  pick(id: string): void;
  star(a: Asset, yes: boolean): void;
  mine: ReadonlySet<string>;
  empty: boolean;
  /** How many markets they follow. Null: their list isn't read. */
  followed: number | null;
}): JSX.Element {
  const plug = usePlug(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    cols = useMemo(() => fits(w), [w]),
    body = useRef<HTMLDivElement>(null),
    [topRow, setTopRow] = useState(0),
    quotes = known(plug.quotes.read());
  /** Where the list stood, and on what, before they looked at one from a comparison. */
  const left = useRef<{ on: string | null; top: number } | null>(null),
    last = useRef(on);
  useEffect(() => {
    left.current = null;
    setTopRow(0);
    if (body.current) body.current.scrollTop = 0;
  }, [group]);
  const followOffset = lines.follow.length * ROW + (lines.follow.length && lines.rest.length ? 11 : 0);
  const viewH = Math.max(300, h - HEADS);
  const overscan = 10;
  const visibleRows = Math.ceil(viewH / ROW);
  const maxTopRow = Math.max(0, Math.ceil((followOffset + lines.rest.length * ROW) / ROW));
  const clampedTopRow = Math.min(topRow, maxTopRow);
  const restStart = Math.min(lines.rest.length, Math.max(0, Math.floor(Math.max(0, clampedTopRow * ROW - followOffset) / ROW) - overscan));
  const restEnd = Math.min(lines.rest.length, restStart + visibleRows + overscan * 2);
  const layoutRef = useRef({ rest: lines.rest, followOffset });
  layoutRef.current = { rest: lines.rest, followOffset };
  useEffect(() => {
    const el = body.current;
    const from = last.current;
    last.current = on;
    if (!el || !on) return;
    if (looks) left.current ??= { on: from, top: el.scrollTop };
    else if (left.current) {
      const back = left.current;
      left.current = null;
      if (back.on === on) {
        el.scrollTop = back.top;
        return;
      }
    }
    const found = el.querySelector('.m-row.on');
    if (found) {
      found.scrollIntoView({ block: 'nearest' });
      return;
    }
    const { rest, followOffset: offset } = layoutRef.current;
    const idx = rest.findIndex((a) => a.id === on);
    if (idx < 0) return;
    const rowTop = offset + idx * ROW;
    if (rowTop < el.scrollTop) el.scrollTop = rowTop;
    else if (rowTop + ROW > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, rowTop + ROW - el.clientHeight);
  }, [on, looks]);
  const few = useMemo(() => [...lines.follow, ...lines.rest], [lines]),
    /** What a short list leaves free. */
    room =
      h -
      HEADS -
      few.length * ROW -
      (lines.follow.length && lines.rest.length ? 11 : 0) -
      (group === 'mine' && followed === null ? ROW : 0) -
      12,
    beside = paths && room >= LEAST && few.some((a) => (paths[a.id]?.length ?? 0) > 1) ? paths : null;
  const row = (a: Asset): JSX.Element => (
    <Row
      key={a.id}
      a={a}
      f={board?.[a.id]}
      path={paths?.[a.id]}
      mark={quotes?.[a.main]?.mark ?? null}
      cols={cols}
      on={a.id === on}
      hoverBus={hoverBus}
      follows={lines.stars.has(a.id)}
      mine={mine.has(a.id)}
      pick={pick}
      star={star}
    />
  );
  return (
    <div
      className={`m-list${beside ? ' short' : ''}`}
      ref={box}
      style={
        {
          '--cols': `14px 18px minmax(${cols.length > 1 ? NAME : SHORT}px,1.7fr) ${cols.map((c) => `minmax(${c.w}px,${c.k === 'range' ? 1.5 : 1}fr)`).join(' ')}`,
        } as CSSProperties
      }
    >
      <div className="m-heads">
        <span />
        <span />
        <span>Name</span>
        {cols.map((c) =>
          c.of ? (
            <button
              key={c.k}
              type="button"
              title={c.tells}
              aria-pressed={sort.k === c.k}
              onClick={() => by({ k: c.k, up: sort.k === c.k ? !sort.up : false })}
            >
              {c.word}
              {sort.k === c.k ? (
                <svg viewBox="0 0 8 8" className={sort.up ? 'turn' : ''} aria-hidden>
                  <path d="M1.500 2.800 4 5.300l2.500-2.500" />
                </svg>
              ) : null}
            </button>
          ) : (
            <span key={c.k} title={c.tells} className={c.k === 'range' ? 'mid' : ''}>
              {c.word}
            </span>
          ),
        )}
      </div>
      <div
        className="m-body"
        ref={body}
        role="listbox"
        aria-label="Markets"
        onPointerLeave={() => hoverBus.set(null)}
        onScroll={(e) => {
          const next = Math.floor(e.currentTarget.scrollTop / ROW);
          if (next !== topRow) setTopRow(next);
        }}
      >
        {lines.follow.map(row)}
        {lines.follow.length && lines.rest.length ? <hr /> : null}
        {restStart > 0 ? <div style={{ height: restStart * ROW }} aria-hidden /> : null}
        {lines.rest.slice(restStart, restEnd).map(row)}
        {restEnd < lines.rest.length ? <div style={{ height: (lines.rest.length - restEnd) * ROW }} aria-hidden /> : null}
        {group === 'mine' && (empty || followed === null) ? (
          <Why
            what="Your list"
            of={[plug.watchlist]}
            none={followed ? 'None of your markets are available here.' : 'Nothing here yet. Press the star beside a market to follow it.'}
          />
        ) : empty ? (
          <p className="words">Nothing of this kind is traded here right now.</p>
        ) : null}
        {lines.follow.length || lines.rest.length ? null : <Why what="The markets" of={[plug.daily?.assets]} />}
      </div>
      {beside ? <HoveredBeside bus={hoverBus} of={few} paths={beside} on={on} pick={pick} /> : null}
    </div>
  );
}

interface RowProps {
  a: Asset;
  f: Figures | undefined;
  path: readonly PathPoint[] | undefined;
  mark: string | null;
  cols: readonly Column[];
  on: boolean;
  hoverBus: HoverBus;
  follows: boolean;
  mine: boolean;
  pick(id: string): void;
  star(a: Asset, yes: boolean): void;
}
const Row = memo(function Row({ a, f, path, mark, cols, on, hoverBus, follows, mine, pick, star }: RowProps): JSX.Element {
  const m = useMarket(a.main);
  const over = useSyncExternalStore(hoverBus.watch, () => hoverBus.get() === a.id);
  const cell = (k: Key): ReactNode => {
    switch (k) {
      case 'line':
        return <Small path={path} m={m} tone={tone(dayIn(f).move, 4) as 'up'} />;
      case 'price':
        return <Price id={a.main} />;
      case 'day':
        return <Moved id={a.main} hangs />;
      case 'times':
        return f?.times ? (
          <span className={Number(f.times) >= 2 ? 'much' : Number(f.times) >= 1 ? '' : 'low'}>{Number(f.times).toFixed(1)}</span>
        ) : (
          '–'
        );
      case 'week':
      case 'month':
      case 'quarter':
        return <span className={tone(f?.[k], 3)}>{pct(f?.[k], 1)}</span>;
      case 'range': {
        if (!f?.range || !mark) return '–';
        const lo = toPixel(f.range.low),
          hi = toPixel(f.range.high),
          at = Math.max(0, Math.min(1, (toPixel(mark) - lo) / (hi - lo || 1)));
        return (
          <span className="m-range" title={`${priced(m, f.range.low)} to ${priced(m, f.range.high)}`}>
            <i style={{ left: `${(at * 100).toFixed(1)}%` }} />
          </span>
        );
      }
      case 'top':
        return f?.top ? <span className="soft">{pct(f.top.below, 0)}</span> : '–';
      case 'usual':
        return f?.usual ? <span className="soft">±{pct(f.usual, 1, false)}</span> : '–';
      case 'like':
        return f?.like ? <span className="soft">{Math.round(Number(f.like) * 100)}</span> : '–';
      case 'carry':
        return f?.carry ? <span className={tone(neg(f.carry))}>{cash(neg(f.carry), true)}</span> : '–';
      case 'interest':
        return f?.interest ? (
          <span className="soft" data-open>
            ${brief(f.interest)}
          </span>
        ) : (
          '–'
        );
      case 'volume':
        return f?.volume ? (
          <span className="soft" data-open>
            ${brief(f.volume)}
          </span>
        ) : (
          '–'
        );
      case 'listed':
        return f?.listed ? (
          <span className="soft">{Date.now() - f.listed > 300 * 86_400_000 ? new Date(f.listed).getFullYear() : date(f.listed)}</span>
        ) : (
          '–'
        );
    }
  };
  return (
    <div
      className={`m-row${on ? ' on' : ''}${over ? ' over' : ''}`}
      role="option"
      aria-selected={on}
      {...leadsAtOnce(() => pick(a.id))}
      onPointerEnter={() => hoverBus.set(a.id)}
    >
      <button
        type="button"
        /* The chosen line's own star is reached with Tab; two hundred of them would be a wall. */
        tabIndex={on ? 0 : -1}
        className="m-star"
        aria-pressed={follows}
        aria-label={follows ? `Stop following ${a.symbol}` : `Follow ${a.symbol}`}
        title={follows ? 'In your watchlist' : 'Add to watchlist'}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          star(a, !follows);
        }}
      >
        <svg viewBox="0 0 14 14" aria-hidden>
          <path d="M7 1.800l1.600 3.300 3.600.5-2.600 2.500.6 3.600L7 10l-3.200 1.700.6-3.600L1.800 5.600l3.600-.5z" />
        </svg>
      </button>
      <Face of={a.symbol} share={a.group === 'stock'} />
      <span className="m-name">
        <span>{a.name ?? a.symbol}</span>
        {a.name && a.name !== a.symbol ? <small>{a.symbol}</small> : null}
        {mine ? <i title="You have some" /> : null}
      </span>
      {cols.map((c) => (
        <span key={c.k} className={`m-${c.k}`}>
          {cell(c.k)}
        </span>
      ))}
    </div>
  );
});
