/** TRIAL ONLY, never merged. The box, its forms, the menu on the page and the small messages. Mounted once, above the frame. */
import '@intafaced/ui/app/parts-shared.css';
import './box.css';
import { Fragment, useEffect, useLayoutEffect, useDeferredValue, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Coin, Icon, type IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { useFavorites } from '../../data/favorites';
import { useSession } from '../../features/session/session';
import { usePreferences } from '../../shared/preferences';
import { findRoom } from '../../app/navigation';
import { preloadScreen } from '../../app/screens';
import { useLocation } from '../../app/location';
import { actionById, actionsFor, exists, isStarred, keyOf, keyProblem, nameOf, thingOfSpec, openOf, setStars, thingId, thingOf, coinOfThing, type Action, type FormSpec, type Thing } from './actions';
import { actResult, often, search, takers, thingResult, type Result } from './search';
import { getWorld, n, readPrices, startWorld, useWorld, type World } from './store';
import { getMine, keepWord, setMine, useMine, wordFor, wordProblem } from './mine';
import { needsAmount, planOf, type Plan } from './plan';
import { str } from '../../data/decimal';
import { back, boxMounted, closeBox, closePageMenu, didIt, doAction, dropToast, editForm, finished, getUi, openBox, openForm, openMenu, pick, push, say, setUi, thingOnPage, useUi, type Menu } from './ui';

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl ';
const K = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;

/* ---- pieces ---- */
export function Line({ points, up, wide = false }: { points: readonly number[] | undefined; up: boolean; wide?: boolean }) {
  const w = wide ? 270 : 64;
  const h = wide ? 62 : 18;
  const lo = points ? Math.min(...points) : 0;
  const span = points ? Math.max(...points) - lo || 1 : 1;
  const d = points?.map((v, i) => `${i ? 'L' : 'M'}${((i * w) / (points.length - 1)).toFixed(1)} ${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join('');
  return (
    <svg className={`bx-line ${up ? 'is-up' : 'is-down'}`} data-wide={wide || undefined} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {d ? <path d={d} vectorEffect="non-scaling-stroke" /> : null}
    </svg>
  );
}
const trend = (value: string | null | undefined) => (n(value) < 0n ? 'is-down' : n(value) > 0n ? 'is-up' : '');
const Mark = ({ coin, icon }: { coin?: string; icon?: IconName }) =>
  coin ? <Coin asset={coin} /> : <span className="bx-ic">{icon ? <Icon name={icon} small /> : null}</span>;

/** What a small widget says about a thing. Shared by the box and Home. */
export function glanceOf(t: Thing, w: World, hidden: boolean) {
  const hide = (s: string) => (hidden ? '••••' : s);
  if (t.kind === 'position') {
    const p = w.positions.find((x) => x.symbol === t.symbol);
    if (!p) return null;
    return { coin: p.coin, name: `${p.coin} ${p.side}`, value: hide(num.moneyChange(p.unrealisedPnl)), tone: hidden ? '' : trend(p.unrealisedPnl), sub: hide(`${num.coin(p.size)} ${p.coin} · ${num.times(p.leverageBps)}`), line: w.lines[p.coin], change: null };
  }
  if (t.kind === 'coin') {
    const c = w.coins.find((x) => x.coin === t.coin);
    if (!c) return null;
    return { coin: c.coin, name: c.name, value: num.price(c.last), tone: '', sub: null, line: w.lines[c.coin], change: c.change };
  }
  if (t.kind === 'balance') {
    const total = t.account === 'cash' ? str(n(w.cash.spot) + n(w.cash.futures)) : w.cash[t.account];
    const split = t.account === 'cash' ? `Spot ${num.money(w.cash.spot)} · Futures ${num.money(w.cash.futures)}` : 'USDC';
    return { icon: 'wallet' as const, name: nameOf(t), value: hide(num.money(total)), tone: '', sub: t.account === 'cash' ? 'USDC' : split, more: hide(split), line: undefined, change: null };
  }
  return null;
}
export function GlanceBody({ thing, hidden, big = false }: { thing: Thing; hidden: boolean; big?: boolean }) {
  const g = glanceOf(thing, useWorld(), hidden);
  if (!g) return null;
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
        g.line ? <Line points={g.line} up={g.change ? n(g.change) >= 0n : (g.line.at(-1) ?? 0) >= (g.line[0] ?? 0)} wide /> : null
      ) : (
        <small>
          {g.change ? <span className={trend(g.change)}>{num.percent(g.change)}</span> : <span className="bx-cut">{g.sub}</span>}
          {g.change ? <Line points={g.line} up={n(g.change) >= 0n} /> : null}
        </small>
      )}
    </>
  );
}

/* ---- the list ---- */
function useWidgets(open: boolean): Thing[] {
  const w = useWorld();
  return useMemo(() => {
    if (!open) return [];
    const out: Thing[] = w.positions.slice(0, 2).map((p) => ({ kind: 'position', symbol: p.symbol }));
    if (w.ready) out.push({ kind: 'balance', account: 'cash' });
    // A watched coin. With nothing watched, the one that moved most today.
    const watched = w.coins.filter((c) => isStarred(c.coin));
    const moved = [...w.coins].sort((a, b) => (n(b.change) > n(a.change) ? 1 : -1));
    for (const c of [...watched, ...moved]) if (out.length < 4 && !out.some((t) => t.kind === 'coin' && t.coin === c.coin)) out.push({ kind: 'coin', coin: c.coin });
    return out;
  }, [open, w]);
}

type Group = { title: string | null; rows: Result[] };
function groupsOf(query: string, context: Thing | null, left: FormSpec | null, path: string): Group[] {
  if (query.trim()) {
    const rows = search(query, context ? coinOfThing(context) : null);
    const more = takers(query);
    const rest = more.rows.filter((r) => !rows.some((x) => x.kind === 'go' && x.label === r.label));
    return [...(rows.length ? [{ title: null, rows }] : []), { title: more.title, rows: rest }];
  }
  const groups: Group[] = [];
  const plan = left && planOf(left);
  if (left && plan)
    groups.push({ title: 'You left this open', rows: [{ id: 'left', kind: 'form', spec: left, count: { action: '', thing: '' }, label: plan.title, sub: 'amount' in left && left.amount ? `${num.coin(left.amount)} ${left.form === 'trade' && left.unit === 'coin' ? left.coin : 'USDC'}` : undefined, icon: 'clock' }] });
  if (context && exists(context))
    groups.push({ title: nameOf(context), rows: actionsFor(context).slice(0, 4).map((a) => ({ ...actResult(a.id, context), label: a.name(context), sub: a.hint })) });
  groups.push({ title: 'You often do this here', rows: often(path) });
  return groups;
}
function useGroups(query: string, context: Thing | null, left: FormSpec | null): Group[] {
  const w = useWorld();
  const mine = useMine();
  const path = useLocation();
  return useMemo(() => {
    void w;
    void mine;
    return groupsOf(query, context, left, path);
  }, [query, context, left, w, mine, path]);
}

const thingIn = (r: Result | undefined): Thing | null => (r?.kind === 'thing' || r?.kind === 'act' ? r.thing : r?.kind === 'form' ? thingOfSpec(r.spec) : null);

function rightOf(r: Result, w: World, hidden: boolean): ReactNode {
  if (r.kind === 'thing' && r.thing.kind === 'coin') {
    const c = w.coins.find((x) => x.coin === coinOfThing(r.thing));
    return c ? (
      <>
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
  if (r.kind === 'keys') return <span className="bx-q">{getMine().keysOff ? 'off' : 'on'}</span>;
  if (hidden && ((r.kind === 'thing' && r.thing.kind === 'balance') || (r.kind === 'form' && r.right && (r.spec.form === 'move' || /you have \d/.test(r.right))))) return '••••';
  const word = r.kind === 'act' ? wordFor(r.action, thingId(r.thing)) : undefined;
  const kind = r.kind === 'go' ? 'Page' : r.kind === 'thing' ? (r.thing.kind === 'order' ? 'Order' : 'Page') : 'Action';
  return (
    <>
      {word ? <K>{word}</K> : null}
      <span className={r.off ? 'bx-warn' : 'bx-q'}>{(r.kind === 'thing' && r.thing.kind === 'order' ? undefined : r.right) ?? kind}</span>
    </>
  );
}
/** What Enter does right now, in a word or two. */
function verbOf(r: Result | undefined): string | null {
  if (!r || r.off) return null;
  if (r.kind === 'type') return 'Go on';
  if (r.kind === 'keys') return getMine().keysOff ? 'Turn on' : 'Turn off';
  if (r.kind === 'form') return 'Open the form';
  if (r.kind === 'act') {
    const a = actionById(r.action);
    return a?.form ? (needsAmount(a.form(r.thing)) ? 'Open the form' : 'Review') : a?.run ? a.name(r.thing) : 'Open';
  }
  return r.kind === 'thing' && openOf(r.thing).startsWith('/trade/futures') ? 'Show on the chart' : 'Open';
}

/** ⌘K while the box is open: what can be done with the thing in front of you. */
function useMenuKey(thing: Thing | null, action?: string) {
  const { menu } = useUi();
  useEffect(() => {
    const toggle = () => (menu ? setUi({ menu: null }) : thing && openMenu(thing, action));
    document.addEventListener('bx:menu', toggle);
    return () => document.removeEventListener('bx:menu', toggle);
  }, [menu, thing, action]);
}

function List() {
  const ui = useUi();
  const w = useWorld();
  const path = useLocation();
  const { hideBalances } = usePreferences();
  const input = useRef<HTMLInputElement>(null);
  // The typed letter is drawn first. The list before it stays until the new one is ready.
  const query = useDeferredValue(ui.query);
  const empty = !query.trim();
  const small = ui.query === '' && !ui.grown && !ui.menu;
  const widgets = useWidgets(empty);
  const groups = useGroups(query, ui.context, ui.left);
  const rows = groups.flatMap((g) => g.rows);
  const first = widgets.length;
  const count = first + rows.length;
  const none = small && ui.at === null;
  const at = none ? -1 : Math.min(ui.at ?? first, Math.max(0, count - 1));
  const row = at >= first ? rows[at - first] : undefined;
  const thing = none ? (ui.context ?? widgets[0] ?? null) : at < first ? widgets[at]! : thingIn(row);
  const highlighted = none || row?.kind === 'form' ? null : thing ? openOf(thing) : row?.kind === 'go' ? row.href : null;
  useMenuKey(thing, row?.kind === 'act' ? row.action : undefined);

  // The box can open before the coins are loaded. What the page is about, and a second ⌘K, are answered once they are.
  useEffect(() => {
    if (!w.ready) return;
    const { context, wantMenu, query: typed } = getUi();
    const now = context ?? thingOnPage();
    if (now !== context) setUi({ context: now });
    if (!wantMenu) return;
    setUi({ wantMenu: false });
    if (!typed && (now ?? widgets[0])) openMenu((now ?? widgets[0])!);
  }, [w.ready, widgets]);

  useLayoutEffect(() => {
    if (!ui.menu) input.current?.focus();
  }, [ui.menu]);
  useLayoutEffect(() => {
    if (at === first) document.getElementById('bx-list')?.scrollTo(0, 0);
    else document.getElementById(`bx-o-${at}`)?.scrollIntoView({ block: 'nearest' });
  }, [at, first]);
  // The highlighted page's code is fetched before Enter.
  useEffect(() => {
    if (!highlighted) return;
    const wait = setTimeout(() => {
      const screen = findRoom(highlighted.split('?')[0]!)?.screen;
      if (screen) preloadScreen(screen);
    }, 60);
    return () => clearTimeout(wait);
  }, [highlighted]);

  const grow = () => setUi({ grown: true, at: null });
  const go = () => {
    // Enter can come before the new list is drawn. It answers what is in the field, never the list before it.
    if (query !== ui.query) {
      const fresh = groupsOf(ui.query, ui.context, ui.left, path)[0]?.rows[0];
      if (fresh) pick(fresh);
    } else if (none) grow();
    else if (at < first) pick(thingResult(widgets[at]!));
    else if (row) pick(row);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || ui.menu) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (!plain) {
      if (e.key === 'Enter') e.preventDefault();
      return;
    }
    const move = (to: number) => {
      e.preventDefault();
      if (count) setUi({ at: (to + count) % count, ...(to >= first && small ? { grown: true } : {}) });
    };
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) go();
    } else if (e.key === 'ArrowDown') move(at < first ? first : at + 1 === count ? 0 : at + 1);
    else if (e.key === 'ArrowUp') move(none ? 0 : at < first ? count - 1 : at === first && first ? 0 : at - 1);
    else if (none && first && e.key === 'ArrowRight') move(0);
    else if (!none && at < first && e.key === 'ArrowRight') move((at + 1) % first);
    else if (!none && at < first && e.key === 'ArrowLeft') move((at - 1 + first) % first);
    else if (e.key === 'ArrowRight' && thing && !none && input.current?.selectionStart === ui.query.length) {
      e.preventDefault();
      openMenu(thing, row?.kind === 'act' ? row.action : undefined);
    }
  };
  const plan = ui.left && planOf(ui.left);
  let index = first;
  return (
    <>
      <div className="bx-in">
        <Icon name="search" />
        <input
          ref={input}
          data-main
          role="combobox"
          aria-expanded={!small}
          aria-controls="bx-list"
          aria-activedescendant={at >= 0 && count ? `bx-o-${at}` : undefined}
          aria-label="Find a coin, buy, move money, or do anything"
          placeholder="Find a coin, buy, move money, or do anything"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={ui.query}
          onChange={(e) => setUi({ query: e.target.value, at: null, menu: null, grown: false })}
          onKeyDown={keys}
        />
        {small ? (
          <button type="button" tabIndex={-1} className="bx-more-of-it" onClick={() => (grow(), input.current?.focus())}>
            <span>{plan ? `Go on: ${plan.title}` : ui.context && exists(ui.context) ? nameOf(ui.context) : 'More'}</span> <K>↓</K>
          </button>
        ) : null}
        <button type="button" className="bx-shut" aria-label="Close" onClick={() => closeBox()}>
          <Icon name="close" small />
        </button>
      </div>
      <div className="bx-body" id="bx-list" role="listbox" aria-label="Results">
        {empty && widgets.length ? (
          <div className="bx-gl">
            {widgets.map((t, i) => (
              <div
                key={thingId(t)}
                id={`bx-o-${i}`}
                role="option"
                aria-selected={at === i}
                className="bx-w"
                onClick={() => pick(thingResult(t))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setUi({ at: i });
                  openMenu(t);
                }}
              >
                <GlanceBody thing={t} hidden={hideBalances} />
                {ui.mod && !ui.menu ? (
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
        {small
          ? null
          : groups.map((g, gi) => (
              <div key={g.title ?? 'all'} className="bx-group" role="group" aria-label={g.title ?? undefined}>
                {g.title ? <div className="bx-grp">{g.title}</div> : null}
                {g.rows.map((r, ri) => {
                  const i = index++;
                  const t = thingIn(r);
                  const open = {
                    id: `bx-o-${i}`,
                    role: 'option',
                    'aria-selected': at === i,
                    onClick: () => pick(r),
                  } as const;
                  if (r.card && gi === 0 && ri === 0)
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
                        <p>
                          {hideBalances && /you have \d/.test(r.card.note) ? 'more than you have' : r.card.note}
                          {r.sub ? ` · ${r.sub}` : ''}
                        </p>
                      </div>
                    );
                  return (
                    <div
                      key={r.id}
                      {...open}
                      aria-disabled={r.off || undefined}
                      className="bx-row"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (!t) return;
                        setUi({ at: i });
                        openMenu(t, r.kind === 'act' ? r.action : undefined);
                      }}
                    >
                      <Mark coin={r.coin} icon={r.icon} />
                      <span className="bx-nm">
                        <b>{r.label}</b>
                        {r.sub ? <span className="bx-q">{hideBalances && r.kind === 'thing' && r.thing.kind === 'position' ? '••••' : r.sub}</span> : null}
                      </span>
                      <span className="bx-r">{rightOf(r, w, hideBalances)}</span>
                      {t ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          className="bx-dots"
                          aria-label={`What you can do with ${nameOf(t)}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setUi({ at: i, grown: ui.query === '' });
                            openMenu(t, r.kind === 'act' ? r.action : undefined);
                          }}
                        >
                          ⋯
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
      </div>
      {small || ui.menu ? null : (
        <Foot where={empty ? (ui.context ? nameOf(ui.context) : 'Everything') : 'Results'} does={at < first ? 'Open' : verbOf(row)} run={go} thing={thing} action={row?.kind === 'act' ? row.action : undefined} />
      )}
    </>
  );
}
/** Always in the same place: where you are, what Enter does now, and the way to everything else. */
function Foot({ where, does, keys = '↵', main = false, off = false, run, thing, action }: { where: ReactNode; does: string | null; keys?: string; main?: boolean; off?: boolean; run?: () => void; thing?: Thing | null; action?: string }) {
  return (
    <div className="bx-foot" data-main-button={main || undefined}>
      <div className="bx-cut">{where}</div>
      <div>
        {does ? (
          <button
            type="button"
            tabIndex={main ? undefined : -1}
            className={main ? 'bx-next' : 'bx-do'}
            disabled={off}
            onClick={run}
            onKeyDown={(e) => {
              // On a review Enter alone never confirms, not even with this button focused. A mouse or a thumb does.
              if (keys !== '↵' && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
            }}
            onKeyUp={(e) => keys !== '↵' && e.key === ' ' && e.preventDefault()}
          >
            {does} <K>{keys}</K>
          </button>
        ) : null}
        {thing && actionsFor(thing).length ? (
          <button type="button" tabIndex={-1} className="bx-do" data-actions onClick={() => openMenu(thing, action)}>
            Actions <K>{MOD}K</K>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* ---- everything you can do with one thing ---- */
type Item = { id: string; name: string; hint?: string; icon: IconName; right?: ReactNode; does: string; run: () => void };
function ActionMenu({ menu }: { menu: Menu }) {
  const input = useRef<HTMLInputElement>(null);
  const mine = useMine();
  const { coins } = useWorld();
  const { thing, set } = menu;
  const id = thingId(thing);
  const typed = menu.typed.trim().toLowerCase();
  const all = actionsFor(thing);
  const step = (next: Partial<Menu>) => setUi({ menu: { ...menu, typed: '', at: 0, ...next } });
  const items: Item[] = all
    .filter((a) => set !== 'key' || keyOf(a))
    .map((a) => {
      const key = set === 'key' ? keyOf(a) : wordFor(a.id, id);
      return {
        id: a.id,
        name: a.name(thing),
        hint: set ? undefined : a.hint,
        icon: a.icon,
        right: key ? <K>{key}</K> : null,
        does: set ? 'Choose' : a.form ? (needsAmount(a.form(thing)) ? 'Open the form' : 'Review') : a.run ? 'Do it' : 'Open',
        run: () => (set ? step({ action: a.id }) : doAction(a.id, thing)),
      };
    });
  if (!set) {
    items.push({ id: 'set-word', name: 'Give one a short word…', icon: 'key', does: 'Choose one', run: () => step({ set: 'word' }) });
    items.push({ id: 'set-key', name: 'Change a letter key…', icon: 'sliders', does: 'Choose one', run: () => step({ set: 'key' }) });
  }
  const score = (item: Item) => {
    const name = item.name.toLowerCase();
    return name.startsWith(typed) ? 0 : name.includes(` ${typed}`) ? 1 : name.includes(typed) ? 2 : 3;
  };
  const shown = typed && !menu.action ? items.filter((a) => score(a) < 3).sort((a, b) => score(a) - score(b)) : items;
  const at = Math.min(menu.at, Math.max(0, shown.length - 1));
  const chosen = menu.action ? all.find((a) => a.id === menu.action) : undefined;
  useLayoutEffect(() => input.current?.focus(), [menu.action, set]);
  useLayoutEffect(() => {
    // In braces: newer Chrome gives back a promise here, and an effect may not return one.
    document.getElementById(`bx-a-${at}`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const now = chosen ? (set === 'word' ? wordFor(chosen.id, id) : keyOf(chosen)) : undefined;
  const pressed = set === 'key' ? menu.typed.slice(-1).toUpperCase() : typed;
  const problem = chosen && pressed ? (set === 'word' ? wordProblem(pressed, coins, now) : keyProblem(pressed, chosen)) : null;
  const backToList = () => step({ action: undefined, at: Math.max(0, items.findIndex((x) => x.id === chosen?.id)) });
  const keep = () => {
    if (!chosen || !pressed || problem) return;
    if (set === 'word') keepWord(pressed, chosen.id, id);
    else setMine({ keys: { ...mine.keys, [chosen.id]: pressed } });
    backToList();
  };
  const remove = () => {
    if (!chosen || !now) return;
    if (set === 'word') keepWord(null, chosen.id, id);
    else {
      const { [chosen.id]: _, ...keys } = mine.keys;
      setMine({ keys });
    }
    backToList();
  };
  const label = chosen ? (set === 'word' ? 'Your short word' : 'The letter') : 'Type to narrow this list';
  const title = chosen ? actResult(chosen.id, thing).label : set === 'word' ? 'Which one gets a short word?' : set === 'key' ? 'Which letter do you want to change?' : nameOf(thing);
  return (
    <>
      <div className="bx-under" onClick={() => setUi({ menu: null })} />
      <div className="bx-act" role="dialog" aria-label={`What you can do with ${nameOf(thing)}`}>
        <div className="bx-grp">{title}</div>
        {chosen ? (
          <div className="bx-press" onClick={() => input.current?.focus()}>
            <div className="bx-caps">{(pressed || now || '').split('').map((c, i) => <K key={i}>{c}</K>)}{pressed || now ? null : <span className="bx-q">Press the letters</span>}</div>
            <p className={problem ? 'bx-warn' : 'bx-q'} role="alert">
              {problem ?? (set === 'word' ? (pressed ? `Type “${pressed}” in the box to do this.` : now ? 'Press new letters to change it.' : 'Up to 12 letters.') : pressed ? `Press ${pressed} on a page to do this.` : 'Press a new letter to change it.')}
            </p>
            {now && !pressed && (set === 'word' || mine.keys[chosen.id]) ? (
              <button type="button" tabIndex={-1} className="bx-do" onClick={remove}>
                {set === 'word' ? 'Remove it' : 'Back to the usual letter'} <K>⌫</K>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="bx-actlist" role="listbox" id="bx-actlist">
            {shown.map((a, i) => (
              <div key={a.id} id={`bx-a-${i}`} role="option" aria-selected={i === at} className="bx-row" data-set={a.id === 'set-word' || undefined} onClick={a.run}>
                <Mark icon={a.icon} />
                <span className="bx-nm">
                  <b>{a.name}</b>
                  {a.hint ? <span className="bx-q">{a.hint}</span> : null}
                </span>
                <span className="bx-r">{a.right}</span>
              </div>
            ))}
            {shown.length === 0 ? <p className="bx-none">Nothing here for “{menu.typed}”.</p> : null}
          </div>
        )}
        <input
          ref={input}
          data-main
          className={chosen ? 'bx-nar bx-unseen' : 'bx-nar'}
          role={chosen ? undefined : 'combobox'}
          aria-expanded={chosen ? undefined : true}
          aria-controls={chosen ? undefined : 'bx-actlist'}
          aria-activedescendant={chosen ? undefined : `bx-a-${at}`}
          aria-label={label}
          placeholder={label}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={chosen && set === 'word' ? 12 : undefined}
          value={menu.typed}
          onChange={(e) => setUi({ menu: { ...menu, typed: e.target.value, at: 0 } })}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.metaKey || e.ctrlKey || e.repeat) return;
              if (chosen) keep();
              else shown[at]?.run();
            } else if (chosen) {
              if (e.key === 'Backspace' && !menu.typed) remove();
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
              e.preventDefault();
              setUi({ menu: { ...menu, at: (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length } });
            } else if (e.key === 'ArrowLeft' && !menu.typed) {
              e.preventDefault();
              back();
            }
          }}
        />
      </div>
      <Foot where={nameOf(thing)} does={chosen ? 'Keep it' : (shown[at]?.does ?? null)} off={Boolean(chosen && (!pressed || problem))} run={chosen ? keep : shown[at]?.run} />
    </>
  );
}

/* ---- forms ---- */
function useAge(): number {
  const { readAt } = useWorld();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  return Math.max(0, Math.round((Math.max(now, readAt) - readAt) / 1000));
}
const OLD_AFTER = 30;
function Price({ value }: { value: string }) {
  const age = useAge();
  return (
    <span>
      {num.exactPrice(value)}{' '}
      <span className={age > OLD_AFTER ? 'bx-warn' : 'bx-q'}>{age > OLD_AFTER ? `· old, read ${age} s ago` : age < 2 ? '· read just now' : `· read ${age} s ago`}</span>
    </span>
  );
}
const Head = ({ title, coin, icon, right }: { title: string; coin?: string; icon?: IconName; right?: ReactNode }) => (
  <div className="bx-crumb">
    <button type="button" aria-label="One step back" onClick={back}>
      <Icon name="back" small />
    </button>
    <Mark coin={coin} icon={icon} />
    <b>{title}</b>
    <span className="bx-r bx-q">{right}</span>
  </div>
);
const iconOf = (spec: FormSpec): IconName => (spec.form === 'move' ? 'swap' : spec.form === 'alert' ? 'bell' : 'trade');

function AmountForm({ spec }: { spec: Extract<FormSpec, { form: 'trade' | 'move' | 'alert' }> }) {
  const w = useWorld();
  const input = useRef<HTMLInputElement>(null);
  const plan = planOf(spec);
  const [tried, setTried] = useState(false);
  const { menu } = useUi();
  const about = useMemo(() => thingOfSpec(spec), [spec]);
  useMenuKey(about);
  useLayoutEffect(() => {
    if (!menu) input.current?.focus();
  }, [menu]);
  useLayoutEffect(() => input.current?.select(), []);
  if (!plan) return null;
  const c = spec.form === 'move' ? undefined : w.coins.find((x) => x.coin === spec.coin);
  const unit = spec.form === 'trade' ? (spec.unit ?? (spec.side === 'buy' ? 'usdc' : 'coin')) : 'usdc';
  const unitName = unit === 'usdc' ? 'USDC' : (spec as { coin: string }).coin;
  const amount = spec.amount ?? '';
  const next = () => {
    if (plan.problem === null) push({ v: 'review', spec });
    else setTried(true);
  };
  const refocus = (next: FormSpec) => (editForm(next), input.current?.focus());
  const facts: [string, ReactNode][] =
    spec.form === 'trade'
      ? [
          [spec.side === 'buy' && unit === 'coin' ? 'You pay about' : plan.to.label, n(amount) > 0n ? (unit === 'coin' && spec.side === 'buy' ? plan.from.value : plan.to.value) : '—'],
          [spec.side === 'buy' ? 'You can use in Spot' : 'You have in Spot', spec.side === 'buy' ? `${num.price(w.cash.spot)} USDC` : `${num.coin(w.held[spec.coin] ?? '0')} ${spec.coin}`],
          ['Price', <Price key="price" value={c!.last} />],
        ]
      : spec.form === 'move'
        ? [
            ['Free in Spot', `${num.price(w.cash.spot)} USDC`],
            ['Free in Futures', `${num.price(w.cash.futures)} USDC`],
          ]
        : [
            ['Price now', <Price key="price" value={c!.last} />],
            ['That is', n(amount) > 0n ? plan.lines[1]!.value : '—'],
          ];
  return (
    <>
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} />
      <div className="bx-form bx-body">
        <label htmlFor="bx-amount">{spec.form === 'alert' ? 'Tell me at' : 'Amount'}</label>
        <div className="bx-field">
          <input
            ref={input}
            id="bx-amount"
            data-main
            inputMode="decimal"
            autoComplete="off"
            aria-label={spec.form === 'alert' ? 'Price' : `Amount in ${unitName}`}
            placeholder="0"
            value={amount}
            onChange={(e) => {
              const value = e.target.value.replace(/,/g, '');
              if (/^\d*\.?\d{0,18}$/.test(value)) editForm({ ...spec, amount: value } as FormSpec);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!e.metaKey && !e.ctrlKey && !e.repeat) next();
            }}
          />
          <span className="bx-unit">{unitName}</span>
        </div>
        {spec.form === 'trade' ? (
          <>
            <span>Typed in</span>
            <Choice label="Typed in" value={unit} options={[['usdc', 'USDC'], ['coin', spec.coin]]} choose={(u) => refocus({ ...spec, amount: u === unit ? amount : '', unit: u })} />
          </>
        ) : spec.form === 'move' ? (
          <>
            <span>From</span>
            <Choice label="From" value={spec.from} options={[['spot', 'Spot to Futures'], ['futures', 'Futures to Spot']]} choose={(from) => refocus({ ...spec, from })} />
          </>
        ) : null}
        {facts.map(([label, value]) => (
          <Fragment key={label}>
            <span>{label}</span>
            <div className="bx-fact">{value}</div>
          </Fragment>
        ))}
        <span />
        <p className="bx-problem" role="alert">
          {plan.problem || (tried && plan.problem === '' ? (spec.form === 'alert' ? 'Type a price first.' : 'Type an amount first.') : '')}
          {plan.fix ? (
            <button type="button" onClick={() => openForm(plan.fix!.spec)}>
              {plan.fix.label}
            </button>
          ) : null}
        </p>
      </div>
      {menu ? null : <Foot where={plan.title} does="Review" main run={next} thing={about} />}
    </>
  );
}
function Choice<T extends string>({ label, value, options, choose }: { label: string; value: T; options: [T, string][]; choose: (v: T) => void }) {
  return (
    <div className="bx-choice" role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => choose(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Only the review below can make one of these, and only this can change anything. */
declare const reviewed: unique symbol;
type Reviewed = Plan & { [reviewed]: true };
const COUNTS: Record<FormSpec['form'], (s: FormSpec) => [string, string] | null> = {
  trade: (s) => (s.form === 'trade' ? [s.side, `coin:${s.coin}`] : null),
  close: (s) => (s.form === 'close' ? [`close-${s.part}`, `position:${s.symbol}`] : null),
  move: (s) => (s.form === 'move' ? ['move', `balance:${s.from}`] : null),
  alert: (s) => (s.form === 'alert' ? ['alert', `coin:${s.coin}`] : null),
  cancel: () => null,
};
function confirm(plan: Reviewed, spec: FormSpec) {
  plan.commit();
  finished(spec);
  say(plan.done.title, plan.done.sub);
  const done = COUNTS[spec.form](spec);
  if (done) didIt(...done);
}

function Review({ spec }: { spec: FormSpec }) {
  useWorld();
  const root = useRef<HTMLDivElement>(null);
  const sent = useRef(false);
  const plan = planOf(spec);
  const { menu } = useUi();
  const about = useMemo(() => thingOfSpec(spec), [spec]);
  useMenuKey(about);
  useLayoutEffect(() => {
    if (!menu) root.current?.focus();
  }, [menu]);
  const age = useAge();
  const old = plan?.price != null && age > OLD_AFTER;
  if (!plan) return null;
  const ready = plan.problem === null && !old;
  const yes = () => {
    if (!ready || sent.current) return;
    sent.current = true;
    confirm(plan as Reviewed, spec);
  };
  const side = (x: Plan['from']) => (
    <div>
      <span className="bx-q">{x.label}</span>
      <strong>
        {x.was ? <s>{x.was}</s> : null} {x.value}
      </strong>
    </div>
  );
  return (
    <div
      ref={root}
      data-main
      tabIndex={-1}
      className="bx-review"
      role="group"
      aria-label={`Review: ${plan.title}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.repeat) {
          e.preventDefault();
          yes();
        }
      }}
    >
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} right="nothing is sent yet" />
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
        {plan.lines.map((l) => (
          <div key={l.label}>
            <span>{l.label}</span>
            <div className={l.tone ? (l.tone === 'warn' ? 'bx-warn' : `is-${l.tone}`) : undefined}>{l.value}</div>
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
        {plan.problem ? (
          <p className="bx-problem" role="alert">
            {plan.problem}
            {plan.fix ? (
              <button type="button" onClick={() => openForm(plan.fix!.spec)}>
                {plan.fix.label}
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      </div>
      {menu ? null : <Foot where={plan.title} does={old ? 'Reading the price again…' : plan.cta} keys={`${MOD}↵`} main off={!ready} run={yes} thing={about} />}
    </div>
  );
}

/* ---- the same menu on the page ---- */
function PageMenuView() {
  const { page } = useUi();
  useMine();
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !page) return;
    const { width, height } = el.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(page.x, innerWidth - width - 8)), top: Math.max(8, Math.min(page.y, innerHeight - height - 8)) });
    el.focus();
  }, [page?.x, page?.y]);
  if (!page) return null;
  const items = actionsFor(page.thing);
  const { keysOff } = getMine();
  const choose = (a: Action) => {
    closePageMenu();
    doAction(a.id, page.thing);
  };
  return (
    <div className="bx bx-pm" data-system="app" data-palette="titanium">
      <div className="bx-veil" data-clear onPointerDown={closePageMenu} onContextMenu={(e) => (e.preventDefault(), closePageMenu())} />
      <div
        ref={root}
        tabIndex={-1}
        role="menu"
        aria-label={`What you can do with ${nameOf(page.thing)}`}
        className="bx-menu"
        style={place ?? { left: page.x, top: page.y }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          if (e.key === 'Escape' || e.key === 'Tab') closePageMenu();
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setUi({ page: { ...page, at: (page.at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length } });
          else if (e.key === 'Enter' && !e.repeat) choose(items[page.at]!);
          else {
            const a = keysOff ? undefined : items.find((x) => keyOf(x) === e.key.toUpperCase());
            if (a && !e.repeat) choose(a);
          }
        }}
      >
        <div className="bx-grp">{nameOf(page.thing)}</div>
        {items.map((a, i) => (
          <button key={a.id} type="button" role="menuitem" tabIndex={-1} className="bx-row" data-on={i === page.at || undefined} onMouseMove={() => i !== page.at && setUi({ page: { ...page, at: i } })} onClick={() => choose(a)}>
            <Mark icon={a.icon} />
            <span className="bx-nm">
              <b>{a.name(page.thing)}</b>
              {a.hint ? <span className="bx-q">{a.hint}</span> : null}
            </span>
            <span className="bx-r">{keyOf(a) && !keysOff ? <K>{keyOf(a)}</K> : null}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Toasts() {
  const { toasts } = useUi();
  return (
    <div className="bx bx-toasts" data-system="app" data-palette="titanium" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="bx-toast">
          <span className="bx-ok">
            <Icon name={t.word ? 'star' : 'check'} small />
          </span>
          <span>
            <b>{t.title}</b>
            {t.sub ? <span className="bx-q">{t.sub}</span> : null}
          </span>
          {t.word ? (
            <button
              type="button"
              className="bx-use"
              onClick={() => {
                const { word } = t;
                if (word) setMine({ words: [...getMine().words, word] });
                dropToast(t.id);
                say(`“${word?.word}” is yours`, 'Type it in the box, then an amount.');
              }}
            >
              Use “{t.word.word}”
            </button>
          ) : null}
          <button type="button" className="bx-x" aria-label="Dismiss" onClick={() => dropToast(t.id)}>
            <Icon name="close" small />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ---- the whole thing ---- */
function Dialog() {
  const ui = useUi();
  const view = ui.stack.at(-1)!;
  useEffect(() => {
    const again = setInterval(() => void readPrices(), 10_000);
    return () => clearInterval(again);
  }, []);
  return (
    <div className="bx bx-portal" data-system="app" data-palette="titanium">
      <div className="bx-veil" onPointerDown={() => closeBox()} />
      <div
        className="bx-box"
        data-full={view.v !== 'list' || ui.query !== '' || ui.grown || Boolean(ui.menu) || undefined}
        role="dialog"
        aria-modal="true"
        aria-label="Find or do anything"
        // A press on an empty part must not take the keyboard away from the box.
        onMouseDown={(e) => !(e.target as Element).closest('input, button') && e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            back();
          }
          if (e.key === 'Tab') {
            const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled):not([tabindex="-1"])')].filter((x) => x.getClientRects().length);
            const i = stops.indexOf(document.activeElement as HTMLElement);
            e.preventDefault();
            stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
          }
        }}
      >
        <Fragment key={`${ui.stack.length}:${view.v}`}>
          {view.v === 'list' ? (
            <List />
          ) : view.v === 'form' && needsAmount(view.spec) ? (
            <AmountForm spec={view.spec as Extract<FormSpec, { form: 'trade' | 'move' | 'alert' }>} />
          ) : (
            <Review spec={view.spec} />
          )}
        </Fragment>
        {ui.menu ? <ActionMenu menu={ui.menu} /> : null}
      </div>
    </div>
  );
}

export function Box() {
  const { open, page } = useUi();
  const { userId } = useSession();
  const { favorites, toggle } = useFavorites(userId);
  const symbols = (coin: string) => {
    const c = getWorld().coins.find((x) => x.coin === coin);
    return [c?.perp, c?.spot].filter((s): s is string => Boolean(s));
  };
  setStars(
    (coin) => symbols(coin).some((s) => favorites.includes(s)),
    (coin) => {
      const on = symbols(coin).filter((s) => favorites.includes(s));
      for (const s of on.length ? on : symbols(coin).slice(0, 1)) toggle(s);
    },
  );
  useLayoutEffect(boxMounted, []);
  useEffect(() => void startWorld(), []);
  return (
    <>
      {open ? <Dialog /> : null}
      {page ? <PageMenuView /> : null}
      <Toasts />
    </>
  );
}
export { openBox };
