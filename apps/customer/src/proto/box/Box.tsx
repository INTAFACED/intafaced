import '@intafaced/ui/app/parts-shared.css';
import './measures.css';
import './box.css';
import './controls.css';
import { Fragment, memo, useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Coin, Icon, Key, SearchInput, type IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { str, type Scaled } from '../../data/decimal';
import { usePreferences } from '../../shared/preferences';
import { observeResize, useEventListener, useInterval, useMediaQuery, useWhenSet } from '../../shared/outside';
import { useLocation } from '../../app/location';
import {
  actionById,
  actionsFor,
  coinOfThing,
  exists,
  keyOf,
  keyProblem,
  rankedActions,
  nameOf,
  openOf,
  pageActions,
  ROWS,
  RUN_ROW,
  setStars,
  thingId,
  thingOf,
  thingOfSpec,
  type Action,
  type FormSpec,
  type Thing,
} from './actions';
import { Hints } from './Hints';
import { digitOf, heldOf } from './keyboard';
import { ScrollBar } from './ScrollBar';
import { registerChosen, shortcut, watchAccents } from './shortcuts';
import { LOST, selectedIndex, type Held } from './selection';
import { installDemoHooks } from './demo-hooks';
import { K, MOD, OwnSign } from './signs';
import { WaitLight } from './WaitLight';
import { openStudio } from './studio';
import { ThemeStudio } from './ThemeStudio';
import { addDemoMessages } from './demo-messages';
import { BarLeft, Spoken, Toasts } from './MessageBar';
import { actionName } from './messages';
import { actResult, normalizeAmountToken, often, search, takers, thingResult, type Result } from './search';
import { PriceCard, RangeTabs } from './PriceCard';
import { ageWords, usePriceAge } from './price-chart';
import { isShown } from './shown';
import { getWorld, n, startWorld, useWorld, type World } from './store';
import { useRowFields } from './Fields';
import { getMine, hasLearned, keepWord, resetRanking, setMine, useMine, wordFor, wordProblem } from './mine';
import { goneOf, needsAmount, planOf, type Plan } from './plan';
import {
  back,
  backToRoot,
  beginWait,
  closeBox,
  closePageMenu,
  dismissHostError,
  doAction,
  editForm,
  getUi,
  isBoxWarmed,
  isLeaving,
  isRecalling,
  KEEP_SEARCH_MS,
  leftOpen,
  listenForKeys,
  type Menu,
  nextPanelHeight,
  openForm,
  openMenu,
  pick,
  push,
  recall,
  refreshPrices,
  registerListInput,
  registerMenuInput,
  registerPortal,
  registerReviewHost,
  registerShortcuts,
  setQuery,
  leaveMenu,
  messages,
  runMessageAction,
  say,
  justTookAway,
  setUi,
  stableRows,
  submitReview,
  thingOnPage,
  tookAway,
  useUi,
  warmBox,
} from './ui';
import { pointerMoved, restPointer } from './pointer';

function Line({ points, up, wide = false }: { points: readonly Scaled[] | undefined; up: boolean; wide?: boolean }) {
  const w = wide ? 270 : 64;
  const h = wide ? 62 : 18;
  let d = '';
  if (points && points.length > 1) {
    let lo = points[0]!;
    let hi = points[0]!;
    for (const v of points) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = hi > lo ? hi - lo : 1n;
    const lastIdx = points.length - 1;
    d = points
      .map((v, i) => {
        const ratio = Number(((v - lo) * 1000n) / span) / 1000;
        const x = String(Math.round(((i * w) / lastIdx) * 10) / 10);
        const y = String(Math.round((h - 2 - ratio * (h - 4)) * 10) / 10);
        return `${i ? 'L' : 'M'}${x} ${y}`;
      })
      .join('');
  }
  return (
    <svg
      className={`bx-line ${up ? 'is-gain' : 'is-down'}`}
      data-wide={wide || undefined}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {d ? <path d={d} vectorEffect="non-scaling-stroke" /> : null}
    </svg>
  );
}

const trend = (value: string | null | undefined) => (n(value) < 0n ? 'is-down' : n(value) > 0n ? 'is-gain' : '');
const Mark = ({ coin, icon }: { coin?: string; icon?: IconName }) =>
  coin ? (
    <span className="bx-coin">
      <Coin asset={coin} />
    </span>
  ) : (
    <span className="bx-ic">{icon ? <Icon name={icon} small /> : null}</span>
  );

function glanceOf(t: Thing, w: World, hidden: boolean) {
  const hide = (s: string) => (hidden ? '••••' : s);
  if (t.kind === 'position') {
    const p = w.positions.find((x) => x.symbol === t.symbol);
    if (!p) return null;
    return {
      coin: p.coin,
      name: `${p.coin} ${p.side}`,
      value: hide(num.moneyChange(p.unrealisedPnl)),
      tone: hidden ? '' : trend(p.unrealisedPnl),
      sub: hide(`${num.coin(p.size)} ${p.coin} · ${num.times(p.leverageBps)}`),
      line: w.lines[p.coin],
      change: null,
    };
  }
  if (t.kind === 'coin') {
    const c = w.coins.find((x) => x.coin === t.coin);
    if (!c) return null;
    return { coin: c.coin, name: c.name, value: num.price(c.last), tone: '', sub: null, line: w.lines[c.coin], change: c.change };
  }
  if (t.kind === 'balance') {
    const total = t.account === 'cash' ? str(n(w.cash.spot) + n(w.cash.futures)) : w.cash[t.account];
    const split = t.account === 'cash' ? `Spot ${num.money(w.cash.spot)} · Futures ${num.money(w.cash.futures)}` : 'USDC';
    return {
      icon: 'wallet' as const,
      name: nameOf(t),
      value: hide(num.money(total)),
      tone: '',
      sub: t.account === 'cash' ? 'USDC' : split,
      more: hide(split),
      line: undefined,
      change: null,
    };
  }
  return null;
}

export function GlanceBody({ thing, hidden, big = false }: { thing: Thing; hidden: boolean; big?: boolean }) {
  const g = glanceOf(thing, useWorld(), hidden);
  if (!g) return null;
  const lineUp = g.change ? n(g.change) >= 0n : g.line && g.line.length > 1 ? g.line.at(-1)! >= g.line[0]! : true;
  return (
    <>
      <small>
        {'coin' in g ? <Coin asset={g.coin!} /> : <Icon name="wallet" small />}
        <span className="bx-cut">{g.name}</span>
      </small>
      <strong className={g.tone}>
        {g.value} {big && g.change ? <span className={`bx-by ${trend(g.change)}`}>{num.percent(g.change)}</span> : null}
      </strong>
      {big && g.sub ? <small className="bx-cut">{'more' in g ? g.more : g.sub}</small> : null}
      {big ? (
        g.line ? (
          <Line points={g.line} up={lineUp} wide />
        ) : null
      ) : (
        <small>
          {g.change ? <span className={trend(g.change)}>{num.percent(g.change)}</span> : <span className="bx-cut">{g.sub}</span>}
          {g.change ? <Line points={g.line} up={n(g.change) >= 0n} /> : null}
        </small>
      )}
    </>
  );
}

function useWidgets(active: boolean): Thing[] {
  const w = useWorld();
  const { watched: favourites } = useMine();
  return useMemo(() => {
    if (!active) return [];
    const out: Thing[] = w.positions.slice(0, 2).map((p) => ({ kind: 'position', symbol: p.symbol }));
    if (w.ready) out.push({ kind: 'balance', account: 'cash' });
    const watched = favourites.flatMap((coin) => w.coins.find((c) => c.coin === coin) ?? []);
    const moved = [...w.coins].sort((a, b) => (n(b.change) > n(a.change) ? 1 : -1));
    for (const c of [...watched, ...moved])
      if (out.length < 4 && !out.some((t) => t.kind === 'coin' && t.coin === c.coin)) out.push({ kind: 'coin', coin: c.coin });
    return out;
  }, [active, w, favourites]);
}

type Group = { title: string | null; rows: Result[] };
function groupsOf(query: string, context: Thing | null, left: FormSpec | null, path: string): Group[] {
  if (query.trim()) {
    const rows = search(query, context ? coinOfThing(context) : null);
    const more = takers(query);
    const rest = more.rows.filter((r) => !rows.some((x) => x.id === r.id || x.label === r.label));
    return [...(rows.length ? [{ title: null, rows }] : []), ...(rest.length ? [{ title: more.title, rows: rest }] : [])];
  }
  const groups: Group[] = [];
  const plan = left && planOf(left);
  if (left && plan)
    groups.push({
      title: 'You left this open',
      rows: [
        {
          id: 'left',
          kind: 'form',
          spec: left,
          count: { action: '', thing: '' },
          label: plan.title,
          sub:
            'amount' in left && left.amount
              ? `${num.coin(left.amount)} ${left.form === 'trade' && left.unit === 'coin' ? left.coin : 'USDC'}`
              : undefined,
          icon: 'clock',
        },
      ],
    });
  if (context && exists(context))
    groups.push({
      title: nameOf(context),
      rows: pageActions(context)
        .slice(0, 4)
        .map((a) => ({ ...actResult(a.id, context), label: a.name(context), sub: a.hint })),
    });
  groups.push({ title: 'You often do this here', rows: often(path) });
  return groups;
}

function startersOf(path: string, w: World, carded: readonly Thing[]): Group[] {
  const phone = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const most = phone ? 4 : 6;
  const recent: Result[] = getMine()
    .recent.slice(0, phone ? 2 : 3)
    .map((q) => ({ id: `recent:${q}`, kind: 'type', text: q, label: q, right: 'Search', icon: 'clock' }));
  const positions = w.positions
    .filter((p) => !carded.some((t) => t.kind === 'position' && t.symbol === p.symbol))
    .slice(0, 2)
    .map((p) => thingResult({ kind: 'position', symbol: p.symbol }));
  const groups: Group[] = [];
  if (recent.length) groups.push({ title: 'Recent', rows: recent });
  groups.push({ title: 'Suggestions', rows: [...positions, ...often(path)].slice(0, most - recent.length) });
  return groups;
}

const EMPTY_GROUPS: Group[] = [];
function useGroups(query: string, context: Thing | null, left: FormSpec | null, small: boolean, carded: readonly Thing[]): Group[] {
  const w = useWorld();
  const mine = useMine();
  const path = useLocation();
  const prevRef = useRef<readonly Group[]>(EMPTY_GROUPS);
  return useMemo(() => {
    void mine;
    const next = small ? startersOf(path, w, carded) : groupsOf(query, context, left, path);
    const kept = stableRows(next, prevRef.current, !w.ready || w.refreshing);
    if (next.length > 0) prevRef.current = next;
    return kept as Group[];
  }, [query, context, left, small, w, mine, path, carded]);
}

const thingIn = (r: Result | undefined): Thing | null =>
  r?.kind === 'thing' || r?.kind === 'act'
    ? r.thing
    : r?.kind === 'form'
      ? thingOfSpec(r.spec)
      : r && ROWS[r.id]
        ? { kind: 'row', id: r.id }
        : r?.kind === 'go' && r.id.startsWith('room:')
          ? thingOf(`page:${r.href}`)
          : null;

function PriceAge() {
  const age = usePriceAge();
  return age ? (
    <span className="bx-q" data-bx="age">
      {age}
    </span>
  ) : null;
}

function rightOf(r: Result, w: World, hidden: boolean): ReactNode {
  if (r.kind === 'thing' && r.thing.kind === 'coin') {
    const c = w.coins.find((x) => x.coin === coinOfThing(r.thing));
    return c ? (
      <>
        <PriceAge />
        <Line points={w.lines[c.coin]} up={n(c.change) >= 0n} />
        <span>{num.price(c.last)}</span>
        <span className={`bx-chg ${trend(c.change)}`}>{num.percent(c.change)}</span>
      </>
    ) : null;
  }
  if (r.kind === 'thing' && r.thing.kind === 'position') {
    const symbol = r.thing.symbol;
    const p = w.positions.find((x) => x.symbol === symbol);
    return p ? <span className={hidden ? '' : trend(p.unrealisedPnl)}>{hidden ? '••••' : num.moneyChange(p.unrealisedPnl)}</span> : null;
  }
  if (
    hidden &&
    ((r.kind === 'thing' && r.thing.kind === 'balance') ||
      (r.kind === 'form' && r.right && (r.spec.form === 'move' || /you have \d/.test(r.right))))
  )
    return '••••';
  const word = r.kind === 'act' ? wordFor(r.action, thingId(r.thing)) : ROWS[r.id] ? wordFor(RUN_ROW, `row:${r.id}`) : undefined;
  const kind = r.kind === 'go' ? 'Page' : r.kind === 'thing' ? (r.thing.kind === 'order' ? 'Order' : 'Page') : 'Action';
  return (
    <>
      {word ? <K>{word}</K> : null}
      <span className={r.off ? 'bx-warn' : 'bx-q'}>
        {r.kind === 'keys'
          ? getMine().keysOff
            ? 'off'
            : 'on'
          : ((r.kind === 'thing' && r.thing.kind === 'order' ? undefined : r.right) ?? kind)}
      </span>
    </>
  );
}

const sameRow = (a: Result, b: Result) => a === b || JSON.stringify(a) === JSON.stringify(b);
const RowBody = memo(
  function RowBody({ r, w, hidden }: { r: Result; w: World; hidden: boolean; mine: unknown }) {
    usePreferences();
    return (
      <>
        <Mark coin={r.coin} icon={r.icon} />
        <span className="bx-nm">
          <b>{r.label}</b>
          {r.sub ? <span className="bx-q">{hidden && r.kind === 'thing' && r.thing.kind === 'position' ? '••••' : r.sub}</span> : null}
        </span>
        <span className="bx-r">{rightOf(r, w, hidden)}</span>
      </>
    );
  },
  (a, b) => a.w === b.w && a.mine === b.mine && a.hidden === b.hidden && sameRow(a.r, b.r),
);

function whyNot(spec: FormSpec, hidden: boolean): string | null {
  const problem = planOf(spec)?.problem;
  if (!problem) return null;
  return hidden ? problem.replace(/: [^:]*\d.*$/, '.') : problem;
}

function verbOf(r: Result | undefined): string | null {
  if (!r || r.off) return null;
  if (r.kind === 'type') return 'Go on';
  if (r.kind === 'keys') return getMine().keysOff ? 'Turn on' : 'Turn off';
  if (r.kind === 'form') return 'Open the form';
  if (r.kind === 'act') {
    const a = actionById(r.action);
    if (!a) return 'Open';
    if ('form' in a && a.form) return needsAmount(a.form(r.thing)) ? 'Open the form' : 'Review';
    if ('run' in a && a.run) return a.name(r.thing);
    return 'Open';
  }
  return r.kind === 'thing' && openOf(r.thing).startsWith('/trade/futures') ? 'Show on the chart' : 'Open';
}

function useMenuKey(thing: Thing | null, action?: string, active = true, row?: string) {
  const { menu } = useUi();
  useEventListener(active ? document : null, 'bx:menu', () => {
    if (menu) setUi({ menu: null });
    else if (thing) openMenu(thing, action, row);
  });
}

const rankOf = (e: KeyboardEvent): 1 | 2 | null => {
  const held = heldOf(e.nativeEvent);
  return e.key !== 'Enter' ? null : held === 'mod' ? 1 : held === 'alt' ? 2 : null;
};
const RANK_SIGNS = ['↵', `${MOD}↵`, MOD === '⌘' ? '⌥↵' : 'Alt ↵'];

function useNumberSigns(held: boolean): boolean {
  const [scrolled, setScrolled] = useState(false);
  useWhenSet(held ? null : true, () => setScrolled(false));
  useEventListener(held ? document : null, 'scroll', () => setScrolled(true), true);
  return held && !scrolled;
}

const VEILS = [1, 1.5, 2, 3, 4.5, 7, 10, 14.4];
const FIVE = 5;
function List({ active }: { active: boolean }) {
  const ui = useUi();
  const mine = useMine();
  const path = useLocation();
  const w = useWorld();
  const { hideBalances } = usePreferences();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastScrolled = useRef<Element | null>(null);
  const query = ui.query;
  const empty = !query.trim();
  const small = ui.query === '' && !ui.grown && !ui.menu;
  const phone = useMediaQuery('(max-width: 767px)');
  const widgetsNow = useWidgets(empty);
  const left = leftOpen();
  const groupsNow = useGroups(query, ui.context, left, small, widgetsNow);
  const still = useRef({ widgets: widgetsNow, groups: groupsNow });
  if (!isLeaving()) still.current = { widgets: widgetsNow, groups: groupsNow };
  const { widgets, groups } = still.current;
  const rows = groups.flatMap((g) => g.rows);
  const first = widgets.length;
  const count = first + rows.length;
  const none = small && ui.at === null && rows.length === 0;
  const listed = useMemo(
    () => ({
      query,
      keys: [...widgets.map((t) => `w:${thingId(t)}`), ...groups.flatMap((g) => g.rows.map((r) => `r:${r.id}`))],
      groups: [...widgets.map(() => 'widgets'), ...groups.flatMap((g) => g.rows.map(() => g.title ?? 'all'))],
    }),
    [query, widgets, groups],
  );
  const held = useRef<Held | null>(null);
  const lastCard = useRef(0);
  const lastRow = useRef('');
  if (!ui.open) {
    lastCard.current = 0;
    if (held.current && held.current.closedAt === undefined) held.current = { ...held.current, closedAt: performance.now() };
  } else if (held.current?.closedAt !== undefined) {
    held.current = performance.now() - held.current.closedAt < KEEP_SEARCH_MS ? { ...held.current, closedAt: undefined } : null;
  }
  const before = ui.open ? held.current : null;
  const ourDoing = Boolean(before?.thing && justTookAway(before.thing) && thingOf(before.thing) && exists(thingOf(before.thing)!));
  const at = none ? -1 : selectedIndex(listed, ui.at, first, before && ourDoing ? { ...before, targeted: false } : before);
  const lost = at === LOST;
  const thingAt = (i: number) => (i < first ? widgets[i] : thingIn(rows[i - first]));
  const targetAt = (i: number) => {
    const t = thingAt(i);
    return t?.kind === 'coin' || t?.kind === 'position' || t?.kind === 'order';
  };
  held.current = !ui.open
    ? held.current
    : lost
      ? { ...listed, key: held.current?.key ?? null, at: ui.at, targeted: true }
      : at >= 0
        ? { ...listed, key: listed.keys[at] ?? null, at: ui.at, targeted: targetAt(at), thing: thingAt(at) ? thingId(thingAt(at)!) : null }
        : null;
  if (at >= 0 && at < first) lastCard.current = at;
  lastRow.current = `bx-o-${count - 1}`;
  useWhenSet(listed.keys.join('|'), restPointer);
  const row = at >= first ? rows[at - first] : undefined;
  const thing = lost ? null : none ? (ui.context ?? widgets[0] ?? null) : at < first ? widgets[at]! : thingIn(row);
  const rowId = lost || none ? undefined : at < first ? thingId(widgets[at]!) : row?.id;
  const fields = useRowFields(phone ? undefined : row, ui.open, {
    enter: () => at >= 0 && setUi({ at }),
    backToSearch: () => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    },
    close: () => closeBox(),
    searchIsEmpty: ui.query === '',
  });
  useMenuKey(thing, row?.kind === 'act' ? row.action : row?.kind === 'form' ? row.count.action : undefined, active, rowId);

  useWhenSet(w.ready ? true : null, () => {
    const { context, wantMenu, query: typed } = getUi();
    const now = context ?? thingOnPage();
    if (now !== context) setUi({ context: now });
    if (!wantMenu) return;
    setUi({ wantMenu: false });
    if (!typed && (now ?? widgets[0])) openMenu((now ?? widgets[0])!);
  });

  const attachInput = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    registerListInput(el);
  }, []);

  const scrollSelected = useCallback((el: HTMLDivElement | null) => {
    if (!el || el === lastScrolled.current) return;
    lastScrolled.current = el;
    const scroller = el.closest<HTMLElement>('.bx-body');
    if (scroller && el.id === lastRow.current) scroller.scrollTop = scroller.scrollHeight;
    else el.scrollIntoView({ block: 'nearest' });
  }, []);

  registerChosen({ thing, text: lost ? null : (row?.card?.get ?? row?.label ?? (thing && nameOf(thing))), cards: widgets });
  const signs = useNumberSigns(ui.open && ui.mod && !ui.menu);
  const runRank = (rank: 1 | 2) => {
    const action =
      thing && rankedActions(thing, row?.kind === 'act' ? row.action : row?.kind === 'form' ? row.count.action : undefined)[rank];
    if (thing && action) doAction(action.id, thing);
  };

  const groupStarts = useMemo(() => {
    const starts: number[] = [];
    let cursor = first;
    for (const g of groups) {
      if (g.rows.length) starts.push(cursor);
      cursor += g.rows.length;
    }
    return starts;
  }, [groups, first]);

  const grow = () => setUi({ grown: true, at: null });
  const choose = (i: number, more: { grown?: boolean } = {}) => {
    const t = thingAt(i);
    held.current = { ...listed, key: listed.keys[i] ?? null, at: i, targeted: targetAt(i), thing: t ? thingId(t) : null };
    setUi({ at: i, ...more });
  };
  const growToFirst = () => {
    held.current = null;
    setUi({ grown: true, at: first });
  };
  const chooseAndGrow = (i: number) => {
    if (!small) return choose(i);
    if (at < first) return growToFirst();
    const full = groupsOf(query, ui.context, left, path).flatMap((g) => g.rows);
    const same = full.findIndex((r) => r.id === rows[i - first]?.id);
    held.current = null;
    setUi({ grown: true, at: first + Math.max(0, same) });
  };
  const go = () => {
    if (lost) return;
    if (none) grow();
    else if (at < first) pick(thingResult(widgets[at]!));
    else if (fields.count) fields.run();
    else if (row) pick(row);
  };
  const tab = () => {
    if (fields.count) fields.firstEmpty();
    else go();
  };
  const waitingHint = useRef<string | null>(null);
  const clickTab = () => {
    inputRef.current?.focus({ preventScroll: true });
    if (w.ready) tab();
    else waitingHint.current = ui.query;
  };
  useWhenSet(w.ready ? true : null, () => {
    const waited = waitingHint.current;
    waitingHint.current = null;
    if (waited !== null && getUi().open && getUi().query === waited && !getUi().menu) tab();
  });
  const typed = (next: string) => {
    const word = next.endsWith(' ') ? next.trim().toLowerCase() : '';
    const asked = word && row?.kind === 'act' && ui.query.trim().toLowerCase() === word && wordFor(row.action, thingId(row.thing)) === word;
    if (asked && fields.count) fields.firstEmpty();
    else setQuery(next);
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || ui.menu) return;
    const mod = e.metaKey || e.ctrlKey;
    const plain = !mod && !e.altKey && !e.shiftKey;

    const marked = e.currentTarget.selectionStart !== e.currentTarget.selectionEnd || !window.getSelection()?.isCollapsed;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c' && !marked && thing) {
      if (!actionsFor(thing).some((a) => a.id === 'copy-price')) return;
      e.preventDefault();
      if (!e.repeat) doAction('copy-price', thing);
      return;
    }

    if (fields.count && !mod && !e.altKey) {
      const atEnd = e.currentTarget.selectionStart === ui.query.length;
      if (e.key === 'Tab' || (plain && e.key === 'ArrowRight' && atEnd)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'ArrowRight') fields.first();
        else if (e.shiftKey) fields.last();
        else fields.firstEmpty();
        return;
      }
    }

    if (mod && !e.altKey && !e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) runRank(1);
      return;
    }

    if (mod && !e.altKey && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      if (!groupStarts.length) return;
      if (e.key === 'ArrowDown') {
        const nextGroup = groupStarts.find((start) => start > at);
        chooseAndGrow(nextGroup ?? count - 1);
      } else {
        const prevGroup = [...groupStarts].reverse().find((start) => start < at);
        if (prevGroup !== undefined) choose(prevGroup);
        else if (first > 0) choose(0);
      }
      return;
    }

    if (e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      if (lost || count <= first) return;
      if (e.key === 'ArrowDown') choose(Math.min(count - 1, (at < first ? first - 1 : at) + FIVE));
      else if (at >= first) choose(Math.max(first, at - FIVE));
      return;
    }

    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !e.shiftKey) go();
      return;
    }

    if (!plain) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.altKey && !mod && !e.shiftKey && !e.repeat) runRank(2);
      }
      return;
    }

    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      const scroller = document.getElementById('bx-list');
      scroller?.scrollBy({ top: (e.key === 'PageDown' ? 1 : -1) * Math.max(120, scroller.clientHeight - 60), behavior: 'smooth' });
      return;
    }

    const move = (to: number, expand = false) => {
      e.preventDefault();
      if (!count) return;
      if (expand && small) growToFirst();
      else choose(Math.max(0, Math.min(count - 1, to)));
    };

    const atTop = none || (!lost && at <= first);
    if (e.key === 'ArrowUp' && e.repeat && !isRecalling() && atTop) return e.preventDefault();
    if ((e.key === 'ArrowUp' && (isRecalling() || (ui.query === '' && atTop))) || (e.key === 'ArrowDown' && isRecalling())) {
      if (recall(e.key === 'ArrowUp' ? 1 : -1)) return e.preventDefault();
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) go();
    } else if (e.key === 'ArrowDown') {
      if (none) move(first > 0 ? 0 : 0, first === 0);
      else if (at < first) move(first < count ? first : at, first < count);
      else if (at + 1 < count) move(at + 1);
      else if (small) {
        e.preventDefault();
        growToFirst();
      } else e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      if (none || lost) move(0);
      else if (at < first) e.preventDefault();
      else if (at === first) {
        if (first > 0) move(Math.min(lastCard.current, first - 1));
        else e.preventDefault();
      } else move(at - 1);
    } else if (none && first && e.key === 'ArrowRight') move(0);
    else if (!none && at < first && e.key === 'ArrowRight') move(Math.min(first - 1, at + 1));
    else if (!none && at < first && e.key === 'ArrowLeft') move(Math.max(0, at - 1));
    else if (e.key === 'ArrowRight' && thing && !none && inputRef.current?.selectionStart === ui.query.length) {
      e.preventDefault();
      openMenu(thing, row?.kind === 'act' ? row.action : undefined, rowId);
    }
  };

  const top = empty ? undefined : groups[0]?.rows[0];
  const priced = top?.kind === 'thing' && top.thing.kind === 'coin' ? w.coins.find((c) => c.coin === coinOfThing(top.thing)) : undefined;
  const plan = left && planOf(left);
  let index = first;
  return (
    <>
      <div className="bx-in">
        <Icon name="search" />
        <SearchInput
          ref={attachInput}
          data-main
          role="combobox"
          aria-expanded={!small}
          aria-controls="bx-list"
          aria-activedescendant={at >= 0 && count ? `bx-o-${at}` : undefined}
          aria-label="Find a coin, buy, move money, or do anything"
          placeholder={phone ? 'Find or do anything' : 'Find a coin, buy, move money, or do anything'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={ui.query}
          onChange={(e) => typed(e.target.value)}
          onKeyDown={keys}
        />
        {fields.node}
        {small ? (
          <Key variant="quiet" tabIndex={-1} data-bx="more-of-it" onClick={() => (grow(), inputRef.current?.focus())}>
            <span>{plan ? `Go on: ${plan.title}` : ui.context && exists(ui.context) ? nameOf(ui.context) : 'More'}</span> <K>↓</K>
          </Key>
        ) : null}
        {at >= 0 && count && !phone ? (
          <Key
            variant="quiet"
            tabIndex={-1}
            data-bx="tab"
            aria-label={fields.count ? 'Fill in what is missing' : (verbOf(at < first ? thingResult(widgets[at]!) : row) ?? 'Open')}
            onClick={clickTab}
          >
            <K>Tab</K>
          </Key>
        ) : null}
        <Key variant="quiet" data-bx="shut" aria-label="Close" onClick={() => closeBox()}>
          <Icon name="close" small />
        </Key>
      </div>
      <div className="bx-veils" aria-hidden="true">
        {VEILS.map((times, i) => (
          <span key={times} style={{ '--bx-veil-times': times, '--bx-veil-from': `${i * 12.5}%` } as CSSProperties} />
        ))}
      </div>
      <div className="bx-body bx-list" id="bx-list" role="listbox" aria-label="Results" data-foot={!(small && none) || undefined}>
        {empty && widgets.length ? (
          <div className="bx-gl">
            {widgets.map((t, i) => (
              <div
                key={thingId(t)}
                ref={at === i ? scrollSelected : undefined}
                id={`bx-o-${i}`}
                role="option"
                aria-selected={at === i}
                aria-posinset={i + 1}
                aria-setsize={small ? widgets.length : count}
                className="bx-w"
                onClick={() => pick(thingResult(t))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  choose(i);
                  openMenu(t, undefined, thingId(t));
                }}
              >
                <GlanceBody thing={t} hidden={hideBalances} />
                {signs ? (
                  <span className="bx-num">
                    <K>
                      {MOD}
                      {i + 1}
                    </K>
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {groups.map((g, gi) => (
          <div key={g.title ?? 'all'} className="bx-group" role="group" aria-label={g.title ?? undefined}>
            {g.title ? <div className="bx-grp">{g.title}</div> : null}
            {priced && gi === 0 ? (
              <div className="bx-grp bx-grp-price">
                Price <RangeTabs listen={active && at === first} menu={Boolean(ui.menu)} />
              </div>
            ) : null}
            {g.rows.map((r, ri) => {
              const i = index++;
              const t = thingIn(r);
              const open = {
                ref: at === i ? scrollSelected : undefined,
                id: `bx-o-${i}`,
                role: 'option',
                'aria-selected': at === i,
                'aria-posinset': i + 1,
                'aria-setsize': count,
                onClick: () => (phone ? pick(r) : choose(i)),
                onDoubleClick: () => (at === i && fields.count ? fields.run() : pick(r)),
              } as const;
              if (r.card && gi === 0 && ri === 0) {
                const stuck = r.kind === 'form' ? whyNot(r.spec, hideBalances) : null;
                return (
                  <div key={r.id} {...open} className="bx-answer">
                    <div>
                      <span className="bx-q">{r.card.giveLabel}</span>
                      <strong>{r.card.give}</strong>
                    </div>
                    <Icon name="arrow" />
                    <div>
                      <span className="bx-q">{r.card.getLabel}</span>
                      <strong>{r.card.get}</strong>
                    </div>
                    <p className={stuck ? 'bx-warn' : undefined}>
                      {stuck ?? r.card.note}
                      {r.sub ? ` · ${r.sub}` : ''}
                    </p>
                  </div>
                );
              }
              if (priced && gi === 0 && ri === 0)
                return (
                  <div
                    key={r.id}
                    {...open}
                    className="bx-row bx-pricecard"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!t) return;
                      choose(i);
                      openMenu(t, undefined, r.id);
                    }}
                  >
                    <PriceCard coin={priced} trend={trend} />
                  </div>
                );
              return (
                <div
                  key={r.id}
                  {...open}
                  aria-disabled={r.off || undefined}
                  className="bx-row"
                  data-bare={!t || small || undefined}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!t) return;
                    choose(i);
                    openMenu(t, r.kind === 'act' ? r.action : undefined, r.id);
                  }}
                >
                  <RowBody r={r} w={w} hidden={hideBalances} mine={mine} />
                  {t && !small ? (
                    <Key
                      variant="quiet"
                      tabIndex={-1}
                      data-bx="dots"
                      aria-label={`What you can do with ${nameOf(t)}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        choose(i, { grown: ui.query === '' });
                        openMenu(t, r.kind === 'act' ? r.action : undefined, r.id);
                      }}
                    >
                      ⋯
                    </Key>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {ui.menu || (small && none) ? null : (
        <Foot
          where={
            <>
              {empty ? (ui.context ? nameOf(ui.context) : 'Everything') : 'Results'}
              {w.refreshFailed ? <StaleAge /> : null}
            </>
          }
          does={lost ? null : at < first ? 'Open' : fields.count ? (fields.ready ? 'Review' : 'Fill it in') : verbOf(row)}
          run={go}
          thing={thing}
          action={row?.kind === 'act' ? row.action : undefined}
          row={rowId}
          told={active}
          plain={!ui.context && !w.refreshFailed}
        />
      )}
    </>
  );
}

function Foot({
  where,
  does,
  keys = '↵',
  main = false,
  danger = false,
  off = false,
  run,
  thing,
  action,
  row,
  told = true,
  plain = false,
}: {
  where: ReactNode;
  does: string | null;
  keys?: string;
  main?: boolean;
  danger?: boolean;
  off?: boolean;
  run?: (eventTimeStamp?: number) => void;
  thing?: Thing | null;
  action?: string;
  row?: string;
  told?: boolean;
  plain?: boolean;
}) {
  return (
    <>
      <OwnSign />
      <div className="bx-foot" data-main-button={main || undefined} data-plain={plain || undefined}>
        {told ? <BarLeft where={where} /> : <div className="bx-cut">{where}</div>}
        <div>
          {does ? (
            <Key
              variant={main && !danger ? 'lime' : 'quiet'}
              tabIndex={main ? undefined : -1}
              data-bx={main ? 'next' : 'do'}
              data-danger={danger || undefined}
              data-hint={main ? (keys === '↵' ? 'Look at it first. Nothing is sent yet.' : 'Send it as shown here') : `${does} with Enter`}
              disabled={off}
              onClick={(e) => run?.(e.timeStamp)}
              onKeyDown={(e) => {
                if (e.repeat) {
                  e.preventDefault();
                  return;
                }
                if (keys !== '↵' && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
              }}
              onKeyUp={(e) => keys !== '↵' && e.key === ' ' && e.preventDefault()}
            >
              {does} <K>{keys}</K>
            </Key>
          ) : null}
          {thing && actionsFor(thing).length ? (
            <Key
              variant="quiet"
              tabIndex={-1}
              data-bx="do"
              data-actions
              data-hint={`Everything you can do with ${nameOf(thing)}`}
              onClick={() => openMenu(thing, action, row)}
            >
              Actions <K>{MOD}K</K>
            </Key>
          ) : null}
        </div>
      </div>
    </>
  );
}

const plainLetters = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

function subsequenceScore(haystack: string, needle: string): number {
  if (haystack.startsWith(needle)) return 0;
  if (haystack.includes(` ${needle}`)) return 1;
  if (haystack.includes(needle)) return 2;
  let hi = 0;
  for (let ni = 0; ni < needle.length; ni += 1) {
    hi = haystack.indexOf(needle[ni]!, hi);
    if (hi < 0) return 4;
    hi += 1;
  }
  return 3;
}

const SHAKE_PX = [0, -7, 7, -5, 6, 0];
const shake = (inside: Element | null) =>
  void inside?.closest('.bx-box')?.animate?.(
    SHAKE_PX.map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: 250, easing: 'ease-in-out' },
  );

type Item = {
  id: string;
  name: string;
  words?: string;
  hint?: string;
  danger?: boolean;
  icon: IconName;
  right?: ReactNode;
  does: string;
  run: () => void;
};
const EXAMPLE_MS = 1_800;
const SAVED_MS = 200;
function LetterExample({ action }: { action: Action }) {
  const [turn, setTurn] = useState(0);
  useInterval(() => setTurn((x) => x + 1), EXAMPLE_MS);
  const free = 'JGYUEZQIXKMVTLRNPFCHODBSWA'.split('').filter((c) => c !== keyOf(action) && keyProblem(c, action) === null);
  if (!free.length) return null;
  return (
    <span className="bx-eg" aria-hidden="true">
      e.g. <K>{free[turn % free.length]}</K>
    </span>
  );
}

function ActionMenu({ menu }: { menu: Menu }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastScrolled = useRef<Element | null>(null);
  const mine = useMine();
  const { coins } = useWorld();
  const message = useUi().toasts.at(-1);
  const { thing, set } = menu;
  const id = thingId(thing);
  const typed = plainLetters(menu.typed.trim());
  const listedNow = actionsFor(thing);
  const stillListed = useRef(listedNow);
  if (!isLeaving()) stillListed.current = listedNow;
  const listed = stillListed.current;
  const all = menu.first ? [...listed.filter((a) => a.id === menu.first), ...listed.filter((a) => a.id !== menu.first)] : listed;
  const step = (next: Partial<Menu>) => setUi({ menu: { ...menu, typed: '', at: 0, from: menu, ...next } });
  const pressedOn = useRef<string | null>(null);
  useEventListener(document, 'pointerup', () => {
    pressedOn.current = null;
  });
  const items: Item[] = all
    .filter((a) => set !== 'key' || keyOf(a))
    .map((a) => {
      const key = set === 'key' ? keyOf(a) : wordFor(a.id, id);
      const does = set
        ? 'Choose'
        : 'form' in a && a.form
          ? needsAmount(a.form(thing))
            ? 'Open the form'
            : 'Review'
          : 'run' in a && a.run
            ? 'Do it'
            : 'Open';
      const sign = key ?? (set ? undefined : (RANK_SIGNS[all.indexOf(a)] ?? (a.chord && `${MOD}${a.chord}`)));
      return {
        id: a.id,
        name: a.name(thing),
        words: a.words,
        hint: set ? undefined : a.hint,
        danger: !set && a.danger,
        icon: a.icon,
        right: sign ? <K>{sign}</K> : null,
        does,
        run: () => (set ? step({ action: a.id }) : doAction(a.id, thing)),
      };
    });
  if (!set) {
    items.push({
      id: 'set-word',
      name: thing.kind === 'row' ? 'Give it a short word…' : 'Give one a short word…',
      words: 'short word alias',
      icon: 'key',
      does: thing.kind === 'row' ? 'Open' : 'Choose one',
      run: () => step({ set: 'word', ...(thing.kind === 'row' ? { action: RUN_ROW } : {}) }),
    });
    for (const w of mine.words.filter((x) => x.thing === id && listed.some((a) => a.id === x.action)))
      items.push({
        id: `drop-word:${w.action}`,
        name: `Remove short word “${w.word}”`,
        words: 'delete alias',
        hint: thing.kind === 'row' ? undefined : listed.find((a) => a.id === w.action)!.name(thing),
        danger: true,
        icon: 'close',
        does: 'Remove',
        run: () => {
          keepWord(null, w.action, id);
          setUi({ menu: { ...menu, typed: '', at: 0 } });
        },
      });
    if (thing.kind !== 'row')
      items.push({
        id: 'set-key',
        name: 'Change a letter key…',
        words: 'key shortcut letter',
        icon: 'sliders',
        does: 'Choose one',
        run: () => step({ set: 'key' }),
      });
    if (thing.kind !== 'row')
      items.push({
        id: 'themes',
        name: 'Change the colours…',
        words: 'theme themes look dark light colour color appearance',
        icon: 'layers',
        does: 'Open',
        run: () => {
          closeBox();
          openStudio();
        },
      });
  }
  const { row } = menu;
  if (!set && row && hasLearned(row))
    items.push({
      id: 'reset-ranking',
      name: 'Reset ranking',
      words: 'forget learned order often opened',
      icon: 'back',
      does: 'Do it',
      run: () => {
        leaveMenu();
        resetRanking(row);
        say('Ranking reset', 'This row starts again, as if you had never opened it.');
      },
    });
  if (!set && message)
    for (const a of message.actions ?? [])
      items.push({
        id: `message:${a.do}`,
        name: actionName(a),
        words: 'message offer',
        hint: 'from the message',
        icon: 'bell',
        does: 'Do it',
        run: () => {
          leaveMenu();
          runMessageAction(message.id, a);
        },
      });
  if (!set && message?.sticky)
    items.push({
      id: 'message:close',
      name: 'Close the message',
      words: 'message dismiss',
      hint: message.title,
      icon: 'close',
      does: 'Close it',
      run: () => {
        leaveMenu();
        messages.drop(message.id);
      },
    });
  const score = (item: Item) => {
    const byName = subsequenceScore(plainLetters(item.name), typed);
    if (byName < 4) return byName;
    return item.words ? Math.min(4, subsequenceScore(plainLetters(item.words), typed) + 1) : 4;
  };
  const shown = typed && !menu.action ? items.filter((a) => score(a) < 4).sort((a, b) => score(a) - score(b)) : items;
  const follow = useRef<{ at: number; typed: string; id?: string }>({ at: menu.at, typed: menu.typed });
  let at = Math.min(menu.at, Math.max(0, shown.length - 1));
  const was = follow.current;
  if (menu.at === was.at && menu.typed === was.typed && was.id !== undefined && shown[at]?.id !== was.id) {
    const again = shown.findIndex((x) => x.id === was.id);
    if (again >= 0) at = again;
  }
  follow.current = { at, typed: menu.typed, id: shown[at]?.id };
  useWhenSet(at === menu.at ? null : at, (i) => {
    const open = getUi().menu;
    if (open) setUi({ menu: { ...open, at: i } });
  });
  const chosen = menu.action ? all.find((a) => a.id === menu.action) : undefined;

  const attachInput = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    registerMenuInput(el);
    if (el) el.focus({ preventScroll: true });
  }, []);

  const panelHeightRef = useRef(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const filtered = useRef(false);
  filtered.current = Boolean(typed) && !menu.action;
  useWhenSet(filtered.current ? typed : null, () => {
    panelHeightRef.current = 0;
    if (panelRef.current) panelRef.current.style.minBlockSize = '';
  });
  const stopPanelResizeRef = useRef<(() => void) | null>(null);
  const attachPanel = useCallback((el: HTMLDivElement | null) => {
    stopPanelResizeRef.current?.();
    stopPanelResizeRef.current = null;
    panelRef.current = el;
    if (!el) {
      panelHeightRef.current = 0;
      return;
    }
    const grow = () => {
      if (filtered.current) return;
      const next = nextPanelHeight({
        current: panelHeightRef.current,
        measured: el.getBoundingClientRect().height,
        fontsReady: getUi().fontsReady,
        open: true,
      });
      if (next !== null && next > panelHeightRef.current) {
        panelHeightRef.current = next;
        el.style.minBlockSize = `${next}px`;
      }
    };
    grow();
    stopPanelResizeRef.current = observeResize(el, grow);
  }, []);

  const scrollSelected = useCallback((el: HTMLDivElement | null) => {
    if (!el || el === lastScrolled.current) return;
    lastScrolled.current = el;
    el.scrollIntoView({ block: 'nearest' });
  }, []);

  const now = chosen ? (set === 'word' ? wordFor(chosen.id, id) : keyOf(chosen)) : undefined;
  const pressed = set === 'key' ? menu.typed.slice(-1).toUpperCase() : typed;
  const problem = chosen && pressed ? (set === 'word' ? wordProblem(pressed, coins, now) : keyProblem(pressed, chosen)) : null;
  const backToList = () =>
    setUi({
      menu: menu.from ?? {
        ...menu,
        action: undefined,
        typed: '',
        at: Math.max(
          0,
          items.findIndex((x) => x.id === chosen?.id),
        ),
      },
    });
  const takeLetter = (letter: string) => {
    if (!chosen || keyProblem(letter, chosen)) return;
    setMine({ keys: { ...mine.keys, [chosen.id]: letter } });
    const shown = getUi().menu;
    setTimeout(() => getUi().menu === shown && backToList(), SAVED_MS);
  };
  const keep = () => {
    if (chosen && !menu.typed.trim()) return shake(panelRef.current);
    if (!chosen || !pressed || problem) return;
    if (set === 'word') keepWord(pressed, chosen.id, id);
    else setMine({ keys: { ...mine.keys, [chosen.id]: pressed } });
    backToList();
  };
  const remove = () => {
    if (!chosen || !now) return;
    if (set === 'word') {
      tookAway(id);
      keepWord(null, chosen.id, id);
    } else {
      const { [chosen.id]: _, ...keys } = mine.keys;
      setMine({ keys });
    }
    backToList();
  };
  const label = chosen ? (set === 'word' ? 'Your short word' : 'The letter') : 'Type to narrow this list';
  const title = chosen
    ? actResult(chosen.id, thing).label
    : set === 'word'
      ? 'Which one gets a short word?'
      : set === 'key'
        ? 'Which letter do you want to change?'
        : nameOf(thing);
  return (
    <>
      <div className="bx-under" onClick={() => setUi({ menu: null })} />
      <div ref={attachPanel} className="bx-act" role="dialog" aria-label={`What you can do with ${nameOf(thing)}`}>
        {typed && !chosen ? null : <div className="bx-grp">{title}</div>}
        {chosen ? (
          <div
            className="bx-press"
            data-taken={Boolean(problem) || undefined}
            data-saved={(set === 'key' && pressed !== '' && pressed === now) || undefined}
            onClick={() => inputRef.current?.focus()}
          >
            <div className="bx-caps">
              {(pressed || now || '').split('').map((c, i) => (
                <K key={i}>{c}</K>
              ))}
              {pressed || now ? null : <span className="bx-q">Press the letters</span>}
            </div>
            <p className={problem ? 'bx-warn' : 'bx-q'} role={problem ? 'alert' : undefined} aria-atomic="true">
              {problem ??
                (set === 'word'
                  ? pressed
                    ? `Type “${pressed}” in the box to do this.`
                    : now
                      ? 'Press new letters to change it.'
                      : 'Up to 12 letters.'
                  : pressed
                    ? `Press ${pressed} on a page to do this.`
                    : 'Press a new letter to change it.')}
              {chosen && set === 'key' && !pressed ? <LetterExample action={chosen} /> : null}
            </p>
            {now && !pressed && (set === 'word' || mine.keys[chosen.id]) ? (
              <Key
                variant="quiet"
                tabIndex={-1}
                data-bx="do"
                onClick={remove}
                onKeyDown={(e) => {
                  if (e.key !== 'Tab') return;
                  e.preventDefault();
                  e.stopPropagation();
                  inputRef.current?.focus();
                }}
              >
                {set === 'word' ? 'Remove it' : 'Back to the usual letter'} <K>⌫</K>
              </Key>
            ) : null}
          </div>
        ) : (
          <div className="bx-actlist" role="listbox" id="bx-actlist">
            {shown.map((a, i) => (
              <Fragment key={a.id}>
                {a.id === 'set-word' && !typed ? (
                  <div className="bx-grp" role="presentation">
                    Make it yours
                  </div>
                ) : null}
                <div
                  ref={i === at ? scrollSelected : undefined}
                  id={`bx-a-${i}`}
                  role="option"
                  aria-selected={i === at}
                  aria-posinset={i + 1}
                  aria-setsize={shown.length}
                  data-danger={a.danger || undefined}
                  className="bx-row"
                  onPointerMove={() => {
                    if (pointerMoved() && i !== at) setUi({ menu: { ...menu, at: i } });
                  }}
                  onPointerDown={(e) => {
                    if (e.button === 0 && !e.ctrlKey) pressedOn.current = a.id;
                  }}
                  onPointerUp={(e) => {
                    const was = pressedOn.current;
                    pressedOn.current = null;
                    if (was !== null && e.button === 0 && !e.ctrlKey) a.run();
                  }}
                >
                  <Mark icon={a.icon} />
                  <span className="bx-nm">
                    <b>{a.name}</b>
                    {a.hint ? <span className="bx-q">{a.hint}</span> : null}
                  </span>
                  <span className="bx-r">{a.right}</span>
                </div>
              </Fragment>
            ))}
            {shown.length === 0 ? <p className="bx-none">Nothing here for “{menu.typed}”.</p> : null}
          </div>
        )}
        <SearchInput
          key={`${set ?? 'main'}:${menu.action ?? ''}`}
          ref={attachInput}
          data-main
          data-bx={chosen ? 'nar-unseen' : 'nar'}
          role={chosen ? undefined : 'combobox'}
          aria-expanded={chosen ? undefined : true}
          aria-controls={chosen ? undefined : 'bx-actlist'}
          aria-activedescendant={chosen || shown.length === 0 ? undefined : `bx-a-${at}`}
          aria-label={label}
          placeholder={label}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={chosen && set === 'word' ? 12 : undefined}
          value={menu.typed}
          onChange={(e) => {
            setUi({ menu: { ...menu, typed: e.target.value, at: 0 } });
            if (chosen && set === 'key') takeLetter(e.target.value.slice(-1).toUpperCase());
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const mod = e.metaKey || e.ctrlKey;
            if (e.key === 'Tab') {
              e.preventDefault();
              e.stopPropagation();
              panelRef.current?.querySelector<HTMLElement>('.bx-press button')?.focus();
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.repeat) return;
              const rank = rankOf(e);
              if (rank && !set) {
                const action = all[rank];
                if (action) {
                  setUi({ menu: null });
                  doAction(action.id, thing);
                }
                return;
              }
              if (mod) return;
              if (chosen) keep();
              else shown[at]?.run();
            } else if (chosen) {
              if (e.key === 'Backspace' && !menu.typed && !e.repeat) remove();
            } else if (mod && !e.altKey && !e.shiftKey && digitOf(e)) {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) shown[digitOf(e)! - 1]?.run();
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
              e.preventDefault();
              const nextIdx = e.key === 'ArrowDown' ? Math.min(shown.length - 1, at + 1) : Math.max(0, at - 1);
              setUi({ menu: { ...menu, at: nextIdx } });
            } else if (!set && (e.key === 'ArrowLeft' || e.key === 'Backspace') && !menu.typed) {
              e.preventDefault();
              if (e.key !== 'Backspace' || !e.repeat) back();
            }
          }}
        />
      </div>
      <Foot
        where={nameOf(thing)}
        plain
        does={chosen ? 'Keep it' : (shown[at]?.does ?? null)}
        off={Boolean(chosen && (!pressed || problem))}
        run={chosen ? keep : shown[at]?.run}
      />
    </>
  );
}

function StaleAge() {
  const age = useAge();
  return (
    <span className="bx-q" data-stale="true">
      {age < 2 ? ' · last prices just now' : age < 60 ? ` · prices ${age}s old` : ` · prices read ${ageWords(age * 1_000)}`}
    </span>
  );
}

function useAge(): number {
  const { readAt } = useWorld();
  const [now, setNow] = useState(() => performance.now());
  useInterval(() => setNow(performance.now()), 1_000);
  return Math.max(0, Math.round((Math.max(now, readAt) - readAt) / 1_000));
}
const OLD_AFTER = 30;
function Price({ value }: { value: string }) {
  const age = useAge();
  return (
    <span>
      {num.exactPrice(value)}{' '}
      <span className={age > OLD_AFTER ? 'bx-warn' : 'bx-q'}>
        {age > OLD_AFTER ? `· old, read ${age} s ago` : age < 2 ? '· read just now' : `· read ${age} s ago`}
      </span>
    </span>
  );
}

const Head = ({ title, coin, icon, right }: { title: string; coin?: string; icon?: IconName; right?: ReactNode }) => (
  <div className="bx-crumb">
    <Key variant="quiet" data-hint-keys={`${MOD}[`} aria-label="One step back" onClick={back}>
      <svg viewBox="0 0 8.5 14" aria-hidden="true">
        <path d="m7.5 1-6.5 6 6.5 6" />
      </svg>
    </Key>
    <Mark coin={coin} icon={icon} />
    <b>{title}</b>
    <span className="bx-r bx-q">{right}</span>
  </div>
);

const iconOf = (spec: FormSpec): IconName => {
  if (spec.form === 'move' || spec.form === 'convert' || spec.form === 'reverse') return 'swap';
  if (spec.form === 'deposit') return 'deposit';
  if (spec.form === 'withdraw') return 'withdraw';
  if (spec.form === 'protect') return 'guard';
  if (spec.form === 'alert') return 'bell';
  return 'trade';
};

function guardFormBackspace(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Backspace') return;
  const target = e.target as HTMLElement | null;
  if (!target || !target.closest('input, textarea')) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function formKeys(e: KeyboardEvent<HTMLElement>, next: (fromKey: boolean) => void, fix: Plan['fix']) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  const mod = e.metaKey || e.ctrlKey;
  const choosing = !mod && !e.altKey && !(e.target instanceof HTMLInputElement);
  if (choosing) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat || e.shiftKey || (mod && e.altKey)) return;
  if (mod) next(true);
  else if (e.altKey && fix) openForm(fix.spec);
}

const caretAtEnd = (el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length);

function tabInForm(box: HTMLElement, back: boolean) {
  const form = box.querySelector<HTMLElement>('.bx-form');
  if (!form) return;
  const stops = [...form.querySelectorAll<HTMLElement>('input, .bx-choice, .bx-problem button')];
  const on = document.activeElement;
  const i = stops.findIndex((x) => x === on || x.contains(on));
  const to = i < 0 ? (back ? stops.length - 1 : 0) : (i + (back ? -1 : 1) + stops.length) % stops.length;
  const stop = stops[to];
  if (!stop) return;
  const el = stop.matches('.bx-choice') ? (stop.querySelector<HTMLElement>('[aria-pressed="true"]') ?? stop.querySelector('button')) : stop;
  el?.focus({ preventScroll: true });
  const seen = form.getBoundingClientRect();
  const at = stop.getBoundingClientRect();
  form.scrollTop = to === 0 ? 0 : form.scrollTop + (at.top + at.height / 2) - (seen.top + seen.height / 2);
}

const FieldError = ({ id, children }: { id: string; children: ReactNode }) => (
  <p id={id} className="bx-problem" role="alert" aria-atomic="true">
    {children}
  </p>
);

function FormHelp({ fix }: { fix?: Plan['fix'] }) {
  const { hideBalances } = usePreferences();
  const { host } = useUi();
  if (!host.error && !fix) return null;
  return (
    <>
      <span />
      <div className="bx-problem">
        {host.error ? (
          <>
            <span role="alert">{host.error}</span>
            <Key variant="quiet" onClick={dismissHostError}>
              Dismiss
            </Key>
          </>
        ) : null}
        {fix ? (
          <Key variant="quiet" onClick={() => openForm(fix.spec)}>
            {hideBalances ? fix.hidden : fix.label} <K>{RANK_SIGNS[2]}</K>
          </Key>
        ) : null}
      </div>
    </>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  choose,
}: {
  label: string;
  value: T;
  options: [T, string][];
  choose: (v: T) => void;
}) {
  return (
    <div
      className="bx-choice"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          const names = [...e.currentTarget.querySelectorAll('button')];
          const i = names.indexOf(e.target as HTMLButtonElement);
          names[i + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1)]?.focus({ preventScroll: true });
        }
        if (e.key === 'Enter' && e.repeat) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {options.map(([v, name]) => (
        <Key
          key={v}
          variant="quiet"
          aria-pressed={v === value}
          onClick={() => choose(v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.repeat) e.preventDefault();
          }}
        >
          {name}
        </Key>
      ))}
    </div>
  );
}

type EditableFormSpec = Extract<FormSpec, { form: 'trade' | 'move' | 'deposit' | 'withdraw' | 'convert' | 'alert' }>;

const typingComma = (raw: string) => raw.replace(/^(\d*),$/, '$1.');

function AmountForm({ spec }: { spec: EditableFormSpec }) {
  const w = useWorld();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const placedOnce = useRef(false);
  const plan = planOf(spec);
  const [tried, setTried] = useState(false);
  const { menu } = useUi();
  const { hideBalances } = usePreferences();
  const about = useMemo(() => thingOfSpec(spec), [spec]);
  useMenuKey(about);

  const attachInput = useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      if (!el || menu) return;
      el.focus({ preventScroll: true });
      if (!placedOnce.current) {
        placedOnce.current = true;
        caretAtEnd(el);
      }
    },
    [menu],
  );

  if (!plan) return null;
  const c = spec.form === 'trade' || spec.form === 'alert' ? w.coins.find((x) => x.coin === spec.coin) : undefined;
  const unit = spec.form === 'trade' ? (spec.unit ?? (spec.side === 'buy' ? 'usdc' : 'coin')) : 'usdc';
  const unitName = spec.form === 'trade' ? (unit === 'usdc' ? 'USDC' : spec.coin) : spec.form === 'convert' ? spec.from : 'USDC';
  const amount = spec.amount ?? '';
  const same = spec.form === 'convert' && spec.from === spec.to;
  const next = (fromKey: boolean) => {
    if (plan.problem === null) return push({ v: 'review', spec }, fromKey);
    setTried(true);
    shake(inputRef.current);
    const wrong = same ? document.querySelector<HTMLElement>('#bx-to [aria-pressed="true"]') : inputRef.current;
    wrong?.focus({ preventScroll: true });
  };
  const refocus = (nextSpec: FormSpec) => {
    editForm(nextSpec);
    inputRef.current?.focus();
  };
  const assetChoices: [string, string][] = [
    ['USDC', 'USDC'],
    ...w.coins.slice(0, 5).map((coin): [string, string] => [coin.coin, coin.coin]),
  ];
  const owned = (figure: string) => (hideBalances ? '••••' : figure);
  const facts: [string, ReactNode][] =
    spec.form === 'trade'
      ? [
          [
            spec.side === 'buy' && unit === 'coin' ? 'You pay about' : plan.to.label,
            n(amount) > 0n ? (unit === 'coin' && spec.side === 'buy' ? plan.from.value : plan.to.value) : '-',
          ],
          [
            spec.side === 'buy' ? 'You can use in Spot' : 'You have in Spot',
            owned(spec.side === 'buy' ? `${num.price(w.cash.spot)} USDC` : `${num.coin(w.held[spec.coin] ?? '0')} ${spec.coin}`),
          ],
          ['Price', <Price key="price" value={c!.last} />],
        ]
      : spec.form === 'move'
        ? [
            ['Free in Spot', owned(`${num.price(w.cash.spot)} USDC`)],
            ['Free in Futures', owned(`${num.price(w.cash.futures)} USDC`)],
          ]
        : spec.form === 'deposit' || spec.form === 'withdraw'
          ? [['Cash in Spot', owned(`${num.price(w.cash.spot)} USDC`)]]
          : spec.form === 'convert'
            ? [
                ['You get about', n(amount) > 0n ? plan.to.value : '-'],
                [
                  `Available ${spec.from}`,
                  owned(spec.from === 'USDC' ? `${num.price(w.cash.spot)} USDC` : `${num.coin(w.held[spec.from] ?? '0')} ${spec.from}`),
                ],
                ['Rate', plan.lines[0]?.value ?? '-'],
              ]
            : [
                ['Price now', <Price key="price" value={c!.last} />],
                ['That is', n(amount) > 0n ? plan.lines[1]!.value : '-'],
              ];

  const errorText =
    (hideBalances ? plan.beside?.hidden : plan.beside?.text) ||
    plan.problem ||
    (tried && plan.problem === '' ? (spec.form === 'alert' ? 'Type a price first.' : 'Type an amount first.') : '');

  return (
    <div className="bx-review" onKeyDownCapture={(e) => formKeys(e, next, plan.fix)} onKeyDown={guardFormBackspace}>
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} />
      <div className="bx-form bx-body">
        <label htmlFor="bx-amount">{spec.form === 'alert' ? 'Tell me at' : 'Amount'}</label>
        <div className="bx-at">
          <div className="bx-field">
            <SearchInput
              ref={attachInput}
              id="bx-amount"
              data-main
              inputMode="decimal"
              autoComplete="off"
              aria-label={spec.form === 'alert' ? 'Price' : `Amount in ${unitName}`}
              aria-invalid={Boolean(errorText && !same) || undefined}
              aria-describedby={same ? 'bx-amount-error' : 'bx-form-error'}
              placeholder="0"
              value={amount}
              onChange={(e) => {
                const raw = e.target.value;
                const value = typingComma(raw);
                if (/^\d*\.?\d{0,18}$/.test(value)) editForm({ ...spec, amount: value } as FormSpec);
                else {
                  const normalized = normalizeAmountToken(raw);
                  if (normalized !== null) editForm({ ...spec, amount: normalized } as FormSpec);
                }
              }}
            />
            <span className="bx-unit">{unitName}</span>
          </div>
          <FieldError id={same ? 'bx-amount-error' : 'bx-form-error'}>{same ? '' : errorText}</FieldError>
        </div>
        {spec.form === 'trade' ? (
          <>
            <span>Typed in</span>
            <Choice
              label="Typed in"
              value={unit}
              options={[
                ['usdc', 'USDC'],
                ['coin', spec.coin],
              ]}
              choose={(u) => spec.market !== 'perp' && refocus({ ...spec, amount: u === unit ? amount : '', unit: u })}
            />
          </>
        ) : spec.form === 'move' ? (
          <>
            <span>From</span>
            <Choice
              label="From"
              value={spec.from}
              options={[
                ['spot', 'Spot to Futures'],
                ['futures', 'Futures to Spot'],
              ]}
              choose={(from) => refocus({ ...spec, from })}
            />
          </>
        ) : spec.form === 'deposit' || spec.form === 'withdraw' ? (
          <>
            <span>Method</span>
            <Choice
              label="Method"
              value={spec.method ?? 'bank'}
              options={[
                ['bank', 'Bank transfer'],
                ['crypto', 'Crypto wallet'],
              ]}
              choose={(method) => refocus({ ...spec, method })}
            />
          </>
        ) : spec.form === 'convert' ? (
          <>
            <span>From</span>
            <Choice label="From asset" value={spec.from} options={assetChoices} choose={(from) => refocus({ ...spec, from })} />
            <span>To</span>
            <div className="bx-at" id="bx-to">
              <Choice label="To asset" value={spec.to} options={assetChoices} choose={(to) => refocus({ ...spec, to })} />
              <FieldError id={same ? 'bx-form-error' : 'bx-to-error'}>{same ? errorText : ''}</FieldError>
            </div>
          </>
        ) : null}
        {facts.map(([label, value]) => (
          <Fragment key={label}>
            <span>{label}</span>
            <div className="bx-fact">{value}</div>
          </Fragment>
        ))}
        <FormHelp fix={plan.fix} />
      </div>
      {menu ? null : (
        <Foot where={plan.title} does="Review" keys={`${MOD}↵`} main off={plan.problem !== null} run={() => next(false)} thing={about} />
      )}
    </div>
  );
}

function ProtectForm({ spec }: { spec: Extract<FormSpec, { form: 'protect' }> }) {
  const w = useWorld();
  const tpRef = useRef<HTMLInputElement | null>(null);
  const slRef = useRef<HTMLInputElement | null>(null);
  const placedOnce = useRef(false);
  const plan = planOf(spec);
  const [tried, setTried] = useState(false);
  const { menu } = useUi();
  const about = useMemo(() => thingOfSpec(spec), [spec]);
  useMenuKey(about);

  const attachTp = useCallback(
    (el: HTMLInputElement | null) => {
      tpRef.current = el;
      if (!el || menu) return;
      el.focus({ preventScroll: true });
      if (placedOnce.current) return;
      placedOnce.current = true;
      caretAtEnd(el);
    },
    [menu],
  );

  if (!plan) return null;
  const p = w.positions.find((x) => x.symbol === spec.symbol);
  if (!p) return null;
  const wrong = plan.wrong ?? {};
  const next = (fromKey: boolean) => {
    if (plan.problem === null) return push({ v: 'review', spec }, fromKey);
    setTried(true);
    shake(tpRef.current);
    (wrong.stopLoss && !wrong.takeProfit ? slRef : tpRef).current?.focus({ preventScroll: true });
  };
  const tpError = wrong.takeProfit ?? (tried && plan.problem === '' ? 'Type a take profit or stop loss price first.' : '');
  const slError = wrong.stopLoss ?? '';
  const slFirst = Boolean(slError && !tpError);
  const update = (field: 'takeProfit' | 'stopLoss', raw: string) => {
    const value = typingComma(raw);
    if (/^\d*\.?\d{0,18}$/.test(value)) editForm({ ...spec, [field]: value });
    else {
      const normalized = normalizeAmountToken(raw);
      if (normalized !== null) editForm({ ...spec, [field]: normalized });
    }
  };
  return (
    <div className="bx-review" onKeyDownCapture={(e) => formKeys(e, next, plan.fix)} onKeyDown={guardFormBackspace}>
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} />
      <div className="bx-form bx-body">
        <label htmlFor="bx-tp">Take profit</label>
        <div className="bx-at">
          <div className="bx-field">
            <SearchInput
              ref={attachTp}
              id="bx-tp"
              data-main
              inputMode="decimal"
              autoComplete="off"
              aria-label="Take profit price"
              aria-invalid={Boolean(tpError) || undefined}
              aria-describedby={slFirst ? 'bx-tp-error' : 'bx-form-error'}
              placeholder="Optional"
              value={spec.takeProfit ?? ''}
              onChange={(e) => update('takeProfit', e.target.value)}
            />
            <span className="bx-unit">USDC</span>
          </div>
          <FieldError id={slFirst ? 'bx-tp-error' : 'bx-form-error'}>{tpError}</FieldError>
        </div>
        <label htmlFor="bx-sl">Stop loss</label>
        <div className="bx-at">
          <div className="bx-field">
            <SearchInput
              ref={slRef}
              id="bx-sl"
              inputMode="decimal"
              autoComplete="off"
              aria-label="Stop loss price"
              aria-invalid={Boolean(slError) || undefined}
              aria-describedby={slFirst ? 'bx-form-error' : 'bx-sl-error'}
              placeholder="Optional"
              value={spec.stopLoss ?? ''}
              onChange={(e) => update('stopLoss', e.target.value)}
            />
            <span className="bx-unit">USDC</span>
          </div>
          <FieldError id={slFirst ? 'bx-form-error' : 'bx-sl-error'}>{slError}</FieldError>
        </div>
        <span>Mark price</span>
        <div className="bx-fact">
          <Price value={p.markPrice} />
        </div>
        <span>Entry price</span>
        <div className="bx-fact">{num.price(p.entryPrice)}</div>
        <FormHelp />
      </div>
      {menu ? null : (
        <Foot where={plan.title} does="Review" keys={`${MOD}↵`} main off={plan.problem !== null} run={() => next(false)} thing={about} />
      )}
    </div>
  );
}

const CHANGED_SINCE_SHOWN = 'A position changed after this review opened, so nothing will be sent. Close it and look again.';

function Review({ spec }: { spec: FormSpec }) {
  useWorld();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const live = planOf(spec);
  const shownAbout = useRef(live?.about);
  const plan = live && live.about !== shownAbout.current ? { ...live, problem: CHANGED_SINCE_SHOWN } : live;
  const { menu, host } = useUi();
  const about = useMemo(() => thingOfSpec(spec), [spec]);
  useMenuKey(about);
  const attachRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      registerReviewHost(el);
      if (el && !menu) el.focus({ preventScroll: true });
    },
    [menu],
  );
  const age = useAge();
  const old = plan?.price != null && age > OLD_AFTER;
  if (!plan)
    return (
      <div data-main tabIndex={-1} className="bx-review" role="group" aria-label="Review">
        <p className="bx-problem" role="alert" aria-atomic="true">
          {goneOf(spec)}
        </p>
      </div>
    );
  const busy = host.phase === 'sending' || host.phase === 'unknown';
  const sent = host.phase === 'done';
  const ready = plan.problem === null && !old && !busy && !sent && !host.enterHeld;
  const yes = (eventTimeStamp: number) => {
    if (!ready) return;
    submitReview(spec, plan, eventTimeStamp);
  };
  const side = (x: Plan['from']) => (
    <div>
      <span className="bx-q">{x.label}</span>
      <strong>
        {x.was ? <s>{x.was}</s> : null} {x.value}
      </strong>
    </div>
  );
  const alertText = host.error ?? plan.problem;
  return (
    <div
      ref={attachRoot}
      data-main
      tabIndex={-1}
      className="bx-review"
      role="group"
      aria-label={`Review: ${plan.title}`}
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        guardFormBackspace(e);
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !e.repeat) yes(e.timeStamp);
      }}
    >
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} right={busy ? 'sending…' : 'nothing is sent yet'} />
      <div className="bx-body">
        <div className="bx-swap">
          {side(plan.from)}
          <Icon name="arrow" />
          {side(plan.to)}
        </div>
        <div className="bx-kvs">
          {plan.price ? (
            <div>
              <span>Price</span>
              <div>
                <Price value={plan.price} />
              </div>
            </div>
          ) : null}
          {host.outcomes?.map((o) => (
            <div key={`outcome:${o.symbol}`} data-outcome={o.status}>
              <span>{o.label}</span>
              <div>{o.status === 'closed' ? 'closed' : `${o.status}${o.note ? `, ${o.note}` : ''}`}</div>
            </div>
          ))}
          {host.outcomes
            ? null
            : plan.lines.map((l) => (
                <div key={l.label}>
                  <span>{l.label}</span>
                  <div className={l.tone ? (l.tone === 'warn' ? 'bx-warn' : l.tone === 'up' ? 'is-gain' : `is-${l.tone}`) : undefined}>
                    {l.value}
                  </div>
                </div>
              ))}
          {plan.changes.length ? <hr /> : null}
          {plan.changes.map((c) => (
            <div key={c.label}>
              <span>{c.label}</span>
              <div>
                <span className="bx-q">{c.before} → </span>
                {c.after}
              </div>
            </div>
          ))}
          {alertText ? (
            <p className="bx-problem" role="alert" aria-atomic="true">
              {alertText}
              {host.error ? (
                <Key variant="quiet" onClick={dismissHostError}>
                  Dismiss
                </Key>
              ) : null}
              {plan.fix ? (
                <Key variant="quiet" onClick={() => openForm(plan.fix!.spec)}>
                  {plan.fix.label}
                </Key>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>
      {menu ? null : (
        <Foot
          where={plan.title}
          does={
            sent
              ? 'Sent once. Each position’s result is shown above.'
              : host.phase === 'unknown'
                ? 'Waiting for confirmation…'
                : host.phase === 'sending'
                  ? 'Sending…'
                  : old
                    ? 'Reading the price again…'
                    : plan.cta
          }
          keys={`${MOD}↵`}
          main
          danger={plan.danger}
          off={!ready}
          run={(ts) => ts !== undefined && yes(ts)}
          thing={about}
        />
      )}
    </div>
  );
}

function PageMenuView() {
  const { page } = useUi();
  useMine();
  const [place, setPlace] = useState<{ left: number; top: number; key: string } | null>(null);
  const key = page ? `${page.x}:${page.y}:${thingId(page.thing)}` : '';
  const attachMenu = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !page) return;
      const { width, height } = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(page.x, innerWidth - width - 8));
      const top = Math.max(8, Math.min(page.y, innerHeight - height - 8));
      setPlace((prev) => (prev && prev.key === key && prev.left === left && prev.top === top ? prev : { left, top, key }));
      el.focus({ preventScroll: true });
    },
    [page, key],
  );
  if (!page) return null;
  const items = pageActions(page.thing);
  const { keysOff } = getMine();
  const choose = (a: Action) => {
    closePageMenu();
    doAction(a.id, page.thing);
  };
  const pos =
    place && place.key === key
      ? { insetInlineStart: place.left, insetBlockStart: place.top }
      : { insetInlineStart: page.x, insetBlockStart: page.y };
  return (
    <div className="bx bx-pm" data-system="app" data-palette="titanium">
      <div className="bx-veil" data-clear onPointerDown={closePageMenu} onContextMenu={(e) => (e.preventDefault(), closePageMenu())} />
      <div
        ref={attachMenu}
        tabIndex={-1}
        role="menu"
        aria-label={`What you can do with ${nameOf(page.thing)}`}
        className="bx-menu"
        style={pos}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          if (e.key === 'Escape' || e.key === 'Tab') closePageMenu();
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
            setUi({ page: { ...page, at: Math.max(0, Math.min(items.length - 1, page.at + (e.key === 'ArrowDown' ? 1 : -1))) } });
          else if (e.key === 'Enter' && !e.repeat) choose(items[page.at]!);
          else {
            const a = keysOff ? undefined : items.find((x) => keyOf(x) === e.key.toUpperCase());
            if (a && !e.repeat) choose(a);
          }
        }}
      >
        <div className="bx-grp">{nameOf(page.thing)}</div>
        {items.map((a, i) => (
          <Key
            key={a.id}
            variant="quiet"
            role="menuitem"
            tabIndex={-1}
            data-bx="row"
            data-on={i === page.at || undefined}
            data-danger={a.danger || undefined}
            onPointerMove={() => pointerMoved() && i !== page.at && setUi({ page: { ...page, at: i } })}
            onClick={() => choose(a)}
          >
            <Mark icon={a.icon} />
            <span className="bx-nm">
              <b>{a.name(page.thing)}</b>
              {a.hint ? <span className="bx-q">{a.hint}</span> : null}
            </span>
            <span className="bx-r">{keyOf(a) && !keysOff ? <K>{keyOf(a)}</K> : null}</span>
          </Key>
        ))}
      </div>
    </div>
  );
}

const WARM_ICONS: readonly IconName[] = [
  'deposit',
  'withdraw',
  'swap',
  'guard',
  'bell',
  'trade',
  'chart',
  'star',
  'check',
  'back',
  'arrow',
  'scale',
  'plus',
  'layers',
];

const RENEW_MS = 10_000;
function Dialog({ open }: { open: boolean }) {
  const ui = useUi();
  const view = ui.stack.at(-1)!;
  useInterval(() => void refreshPrices(), open ? RENEW_MS : null);
  useEventListener(open ? document : null, 'visibilitychange', () => {
    if (isShown() && performance.now() - getWorld().readAt >= RENEW_MS) void refreshPrices();
  });
  return (
    <div
      ref={registerPortal}
      className="bx bx-portal"
      data-open={open || undefined}
      data-warmed={isBoxWarmed() || undefined}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      data-system="app"
      data-palette="titanium"
    >
      <span className="bx-warm" aria-hidden="true">
        {WARM_ICONS.map((name) => (
          <Icon key={name} name={name} small />
        ))}
      </span>
      <Spoken />
      <div className="bx-veil" onPointerDown={() => closeBox()} />
      <div
        className="bx-box"
        data-full={view.v !== 'list' || ui.query !== '' || ui.grown || Boolean(ui.menu) || undefined}
        role="dialog"
        aria-modal="true"
        aria-label="Find or do anything"
        onMouseDown={(e) => !(e.target as Element).closest('input, button') && e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (e.metaKey || e.ctrlKey) backToRoot();
            else back();
          }
          if (e.key === 'Tab' && view.v !== 'list' && !ui.menu) {
            e.preventDefault();
            if (!e.metaKey && !e.ctrlKey && !e.altKey) tabInForm(e.currentTarget, e.shiftKey);
          } else if (e.key === 'Tab') {
            const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled):not([tabindex="-1"])')].filter(
              (x) => x.getClientRects().length,
            );
            const i = stops.indexOf(document.activeElement as HTMLElement);
            e.preventDefault();
            stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
          }
        }}
      >
        <div
          hidden={view.v !== 'list'}
          aria-hidden={view.v !== 'list' || undefined}
          data-busy={ui.busy || undefined}
          style={{ display: view.v === 'list' ? 'contents' : 'none' }}
        >
          <List active={open && view.v === 'list'} />
        </div>
        {view.v !== 'list' ? (
          <Fragment key={`${ui.stack.length}:${view.v}`}>
            {view.v === 'form' && view.spec.form === 'protect' ? (
              <ProtectForm spec={view.spec} />
            ) : view.v === 'form' && needsAmount(view.spec) ? (
              <AmountForm spec={view.spec as EditableFormSpec} />
            ) : (
              <Review key={JSON.stringify(view.spec)} spec={view.spec} />
            )}
          </Fragment>
        ) : null}
        {ui.menu ? <ActionMenu menu={ui.menu} /> : null}
        <ScrollBar />
        <WaitLight on={Boolean(ui.busy)} />
      </div>
    </div>
  );
}

export function Box() {
  const { open, page } = useUi();
  setStars(
    (coin) => getMine().watched.includes(coin),
    (coin) => {
      const cur = getMine().watched;
      setMine({ watched: cur.includes(coin) ? cur.filter((x) => x !== coin) : [...cur, coin] });
    },
  );
  useWhenSet(true, () => {
    registerShortcuts(shortcut);
    watchAccents();
    listenForKeys();
    const end = beginWait();
    void startWorld()
      .then(() => {
        if (installDemoHooks(window as Parameters<typeof installDemoHooks>[0])) addDemoMessages(window);
        warmBox();
      })
      .finally(end);
  });
  return (
    <>
      <Dialog open={open} />
      {page ? <PageMenuView /> : null}
      <Hints />
      <Toasts />
      <ThemeStudio />
    </>
  );
}
