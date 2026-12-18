/** TRIAL ONLY, never merged. The box, its forms, the menu on the page and the small messages. Mounted once, above the frame. */
import '@intafaced/ui/app/parts-shared.css';
import './box.css';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Coin, Icon, type IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { useFavorites } from '../../data/favorites';
import { useSession } from '../../features/session/session';
import { usePreferences } from '../../shared/preferences';
import { findRoom } from '../../app/navigation';
import { preloadScreen } from '../../app/screens';
import { useLocation } from '../../app/location';
import { actionById, actionsFor, exists, isStarred, nameOf, openOf, setStars, thingId, thingOf, coinOfThing, type Action, type FormSpec, type Thing } from './actions';
import { actResult, often, search, thingResult, type Result } from './search';
import { getWorld, n, readPrices, startWorld, useWorld, type World } from './store';
import { getMine, setMine, useMine, wordProblem } from './mine';
import { needsAmount, planOf, type Plan } from './plan';
import { str } from '../../data/decimal';
import { back, boxMounted, closeBox, closePageMenu, didIt, doAction, dropToast, editForm, finished, openBox, openForm, openMenu, pick, push, say, setUi, useUi, type Menu, type View } from './ui';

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
function useGroups(query: string, context: Thing | null, left: FormSpec | null): Group[] {
  const w = useWorld();
  const mine = useMine();
  const path = useLocation();
  return useMemo(() => {
    void w;
    void mine;
    if (query.trim()) return [{ title: null, rows: search(query, context ? coinOfThing(context) : null) }];
    const groups: Group[] = [];
    const plan = left && planOf(left);
    if (left && plan)
      groups.push({ title: 'You left this open', rows: [{ id: 'left', kind: 'form', spec: left, count: { action: '', thing: '' }, label: plan.title, sub: 'amount' in left && left.amount ? `${num.coin(left.amount)} ${left.form === 'trade' && left.unit === 'coin' ? left.coin : 'USDC'}` : undefined, icon: 'clock' }] });
    if (context && exists(context))
      groups.push({ title: nameOf(context), rows: actionsFor(context).slice(0, 4).map((a) => ({ ...actResult(a.id, context), label: a.name(context), sub: a.hint })) });
    groups.push({ title: 'You often do this here', rows: often(path) });
    return groups;
  }, [query, context, left, w, mine, path]);
}

const thingIn = (r: Result | undefined): Thing | null => (r?.kind === 'thing' || r?.kind === 'act' ? r.thing : null);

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
  if (hidden && ((r.kind === 'thing' && r.thing.kind === 'balance') || (r.kind === 'form' && (r.spec.form === 'move' || /you have \d/.test(r.right ?? ''))))) return '••••';
  return r.right ? <span className={r.off ? 'bx-warn' : 'bx-q'}>{r.right}</span> : null;
}

function List() {
  const ui = useUi();
  const w = useWorld();
  const { hideBalances } = usePreferences();
  const input = useRef<HTMLInputElement>(null);
  const empty = !ui.query.trim();
  const widgets = useWidgets(empty);
  const groups = useGroups(ui.query, ui.context, ui.left);
  const rows = groups.flatMap((g) => g.rows);
  const first = widgets.length;
  const count = first + rows.length;
  const at = Math.min(ui.at ?? first, Math.max(0, count - 1));
  const row = at >= first ? rows[at - first] : undefined;
  const thing = at < first ? widgets[at]! : thingIn(row);
  const highlighted = thing ? openOf(thing) : row?.kind === 'go' ? row.href : null;

  useLayoutEffect(() => {
    if (!ui.menu) input.current?.focus();
  }, [ui.menu]);
  // The highlighted page's code is fetched before Enter.
  useEffect(() => {
    if (!highlighted) return;
    const wait = setTimeout(() => {
      const screen = findRoom(highlighted.split('?')[0]!)?.screen;
      if (screen) preloadScreen(screen);
    }, 60);
    return () => clearTimeout(wait);
  }, [highlighted]);
  useEffect(() => {
    const toggle = () => (ui.menu ? setUi({ menu: null }) : thing && openMenu(thing));
    document.addEventListener('bx:menu', toggle);
    return () => document.removeEventListener('bx:menu', toggle);
  }, [ui.menu, thing]);

  const go = () => {
    if (at < first) pick(thingResult(widgets[at]!));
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
      if (count) setUi({ at: (to + count) % count });
    };
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) go();
    } else if (e.key === 'ArrowDown') move(at < first ? first : at + 1 === count ? (first ? 0 : 0) : at + 1);
    else if (e.key === 'ArrowUp') move(at < first ? count - 1 : at === first && first ? 0 : at - 1);
    else if (at < first && e.key === 'ArrowRight') move((at + 1) % first);
    else if (at < first && e.key === 'ArrowLeft') move((at - 1 + first) % first);
    else if (e.key === 'ArrowRight' && thing && input.current?.selectionStart === ui.query.length) {
      e.preventDefault();
      openMenu(thing);
    }
  };
  let index = first;
  return (
    <>
      <div className="bx-in">
        <Icon name="search" />
        <input
          ref={input}
          data-main
          role="combobox"
          aria-expanded="true"
          aria-controls="bx-list"
          aria-activedescendant={rows.length ? `bx-o-${at}` : undefined}
          aria-label="Find a coin, buy, move money, or do anything"
          placeholder="Find a coin, buy, move money, or do anything"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={ui.query}
          onChange={(e) => setUi({ query: e.target.value, at: null, menu: null })}
          onKeyDown={keys}
        />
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
                onMouseMove={() => at !== i && setUi({ at: i })}
                onClick={() => pick(thingResult(t))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setUi({ at: i });
                  openMenu(t);
                }}
              >
                <GlanceBody thing={t} hidden={hideBalances} />
              </div>
            ))}
          </div>
        ) : null}
        {groups.map((g) => (
          <div key={g.title ?? 'all'} className="bx-group" role="group" aria-label={g.title ?? undefined}>
            {g.title ? <div className="bx-grp">{g.title}</div> : null}
            {g.rows.map((r) => {
              const i = index++;
              const t = thingIn(r);
              return (
                <div
                  key={r.id}
                  id={`bx-o-${i}`}
                  role="option"
                  aria-selected={at === i}
                  aria-disabled={r.off || undefined}
                  className="bx-row"
                  onMouseMove={() => at !== i && !ui.menu && setUi({ at: i })}
                  onClick={() => pick(r)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!t) return;
                    setUi({ at: i });
                    openMenu(t);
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
                        setUi({ at: i });
                        openMenu(t);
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
        {!empty && rows.length === 0 ? (
          <p className="bx-none">
            Nothing found for “{ui.query.trim()}”.<span className="bx-q"> Try a coin, a page, or “buy 100 btc”.</span>
          </p>
        ) : null}
      </div>
      <Foot
        left={
          ui.menu ? (
            <span className="bx-q">{nameOf(ui.menu.thing)}</span>
          ) : at < first ? (
            <span>
              <K>←</K>
              <K>→</K>next widget
            </span>
          ) : empty ? (
            widgets.length ? (
              <span>
                <K>↑</K>your widgets
              </span>
            ) : null
          ) : row?.kind === 'form' ? (
            <span className="bx-q">{row.sub?.startsWith('your word') ? 'Change or remove your words: type “words”' : 'Nothing is sent from here'}</span>
          ) : null
        }
        right={
          ui.menu ? (
            <span>
              Do it <K>↵</K>
            </span>
          ) : (
            <>
              {thing ? (
                <span>
                  What you can do <K>{MOD}K</K>
                </span>
              ) : null}
              {!row || row.off ? null : (
                <span>
                  {row?.kind === 'form' ? 'Review' : 'Open'} <K>↵</K>
                </span>
              )}
            </>
          )
        }
      />
      {ui.menu ? <ActionMenu menu={ui.menu} /> : null}
    </>
  );
}
const Foot = ({ left, right }: { left?: ReactNode; right?: ReactNode }) => (
  <div className="bx-foot">
    <div>{left}</div>
    <div>{right}</div>
  </div>
);

/* ---- everything you can do with one thing ---- */
function ActionMenu({ menu }: { menu: Menu }) {
  const input = useRef<HTMLInputElement>(null);
  useMine();
  const typed = menu.typed.trim().toLowerCase();
  const all = actionsFor(menu.thing);
  const score = (a: Action) => {
    const name = a.name(menu.thing).toLowerCase();
    return name.startsWith(typed) ? 0 : name.includes(` ${typed}`) ? 1 : name.includes(typed) ? 2 : 3;
  };
  const shown = typed ? all.filter((a) => score(a) < 3).sort((a, b) => score(a) - score(b)) : all;
  const at = Math.min(menu.at, Math.max(0, shown.length - 1));
  useLayoutEffect(() => input.current?.focus(), []);
  const choose = (a: Action | undefined) => a && doAction(a.id, menu.thing);
  return (
    <>
      <div className="bx-under" onClick={() => setUi({ menu: null })} />
      <div className="bx-act" role="dialog" aria-label={`What you can do with ${nameOf(menu.thing)}`}>
        <div className="bx-grp">{nameOf(menu.thing)}</div>
        <div className="bx-actlist" role="listbox" id="bx-actlist">
          {shown.map((a, i) => (
            <div key={a.id} id={`bx-a-${i}`} role="option" aria-selected={i === at} className="bx-row" onMouseMove={() => i !== at && setUi({ menu: { ...menu, at: i } })} onClick={() => choose(a)}>
              <Mark icon={a.icon} />
              <span className="bx-nm">
                <b>{a.name(menu.thing)}</b>
                {a.hint ? <span className="bx-q">{a.hint}</span> : null}
              </span>
            </div>
          ))}
          {shown.length === 0 ? <p className="bx-none">Nothing here for “{menu.typed}”.</p> : null}
        </div>
        <input
          ref={input}
          data-main
          className="bx-nar"
          role="combobox"
          aria-expanded="true"
          aria-controls="bx-actlist"
          aria-activedescendant={`bx-a-${at}`}
          aria-label="Type to narrow this list"
          placeholder="Type to narrow this list"
          autoComplete="off"
          spellCheck={false}
          value={menu.typed}
          onChange={(e) => setUi({ menu: { ...menu, typed: e.target.value, at: 0 } })}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (!e.metaKey && !e.ctrlKey && !e.repeat) choose(shown[at]);
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
              e.preventDefault();
              setUi({ menu: { ...menu, at: (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length } });
            } else if (e.key === 'ArrowLeft' && !menu.typed) {
              e.preventDefault();
              setUi({ menu: null });
            }
          }}
        />
      </div>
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
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  if (!plan) return null;
  const c = spec.form === 'move' ? undefined : w.coins.find((x) => x.coin === spec.coin);
  const unit = spec.form === 'trade' ? (spec.unit ?? (spec.side === 'buy' ? 'usdc' : 'coin')) : 'usdc';
  const unitName = unit === 'usdc' ? 'USDC' : (spec as { coin: string }).coin;
  const amount = spec.amount ?? '';
  const next = () => {
    if (plan.problem === null) push({ v: 'review', spec });
    else setTried(true);
  };
  const facts: [string, string][] =
    spec.form === 'trade'
      ? [
          [plan.to.label, n(amount) > 0n ? (unit === 'coin' && spec.side === 'buy' ? `${plan.to.value} for ${plan.from.value}` : plan.to.value) : '—'],
          [spec.side === 'buy' ? 'You can use in Spot' : 'You have in Spot', spec.side === 'buy' ? `${num.price(w.cash.spot)} USDC` : `${num.coin(w.held[spec.coin] ?? '0')} ${spec.coin}`],
        ]
      : spec.form === 'move'
        ? [
            ['From', `${spec.from === 'spot' ? 'Spot' : 'Futures'}, ${num.price(w.cash[spec.from])} USDC free`],
            ['To', `${spec.from === 'spot' ? 'Futures' : 'Spot'}, ${num.price(w.cash[spec.from === 'spot' ? 'futures' : 'spot'])} USDC free`],
          ]
        : [
            ['Now', plan.from.value],
            ['That is', n(amount) > 0n ? plan.lines[1]!.value : '—'],
          ];
  return (
    <>
      <Head title={plan.title} coin={plan.coin} icon={iconOf(spec)} right={c ? <Price value={c.last} /> : null} />
      <div className="bx-amt">
        <input
          ref={input}
          data-main
          inputMode="decimal"
          autoComplete="off"
          aria-label={spec.form === 'alert' ? 'Price' : `Amount in ${unitName}`}
          placeholder="0"
          size={Math.max(1, (amount || '0').length)}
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
      <div className="bx-swapkey">
        {spec.form === 'trade' ? (
          <button type="button" onClick={() => (editForm({ ...spec, amount: '', unit: unit === 'usdc' ? 'coin' : 'usdc' }), input.current?.focus())}>
            <Icon name="swap" small /> Type it in {unit === 'usdc' ? spec.coin : 'USDC'} instead
          </button>
        ) : spec.form === 'move' ? (
          <button type="button" onClick={() => (editForm({ ...spec, from: spec.from === 'spot' ? 'futures' : 'spot' }), input.current?.focus())}>
            <Icon name="swap" small /> The other way round
          </button>
        ) : null}
      </div>
      <div className="bx-kvs">
        {facts.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <div>{value}</div>
          </div>
        ))}
        <p className="bx-problem" role="alert">
          {plan.problem || (tried && plan.problem === '' ? (spec.form === 'alert' ? 'Type a price first.' : 'Type an amount first.') : '')}
          {plan.fix ? (
            <button type="button" onClick={() => openForm(plan.fix!.spec, true)}>
              {plan.fix.label}
            </button>
          ) : null}
        </p>
      </div>
      <Foot
        left={
          <span>
            <K>Esc</K>one step back
          </span>
        }
        right={
          <button type="button" className="bx-next" onClick={next}>
            Review <K>↵</K>
          </button>
        }
      />
    </>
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
  useLayoutEffect(() => root.current?.focus(), []);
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
              <button type="button" onClick={() => openForm(plan.fix!.spec, true)}>
                {plan.fix.label}
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="bx-cta">
        <button
          type="button"
          disabled={!ready}
          onClick={yes}
          onKeyDown={(e) => {
            // Enter alone never confirms, not even with this button focused. A mouse or a thumb does.
            if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
          }}
          onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
        >
          {old ? 'Reading the price again…' : plan.cta} <kbd>{MOD}↵</kbd>
        </button>
      </div>
    </div>
  );
}

/* ---- your short words ---- */
const wordWhat = (action: string, thing: string) => {
  const t = thingOf(thing);
  return t && actionById(action) ? actResult(action, t).label : 'Something no longer here';
};
function Words() {
  const { words } = useMine();
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (root.current?.querySelector<HTMLElement>('[data-word]') ?? root.current)?.focus(), [words.length]);
  const step = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-word]') ?? [])];
    const i = all.findIndex((x) => x.contains(document.activeElement) || x === document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  const remove = (word: string) => setMine({ words: words.filter((x) => x.word !== word) });
  return (
    <div ref={root} tabIndex={-1} data-main className="bx-words" onKeyDown={step}>
      <Head title="Your short words" icon="key" />
      <div className="bx-group bx-body">
        {words.map((w) => (
          <div key={w.word} className="bx-row bx-wordrow">
            <button
              type="button"
              data-word
              onClick={() => push({ v: 'word', action: w.action, thing: w.thing, was: w.word })}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' || e.key === 'Delete') remove(w.word);
              }}
            >
              <K>{w.word}</K>
              <b>{wordWhat(w.action, w.thing)}</b>
            </button>
            <button type="button" className="bx-dots" aria-label={`Remove ${w.word}`} onClick={() => remove(w.word)}>
              <Icon name="close" small />
            </button>
          </div>
        ))}
        {words.length === 0 ? <p className="bx-none">No short words yet. When you do the same thing a third time, you’ll be offered one.</p> : null}
      </div>
      <Foot
        left={
          <span>
            <K>Esc</K>one step back
          </span>
        }
        right={
          words.length ? (
            <>
              <span>
                Remove <K>⌫</K>
              </span>
              <span>
                Change <K>↵</K>
              </span>
            </>
          ) : null
        }
      />
    </div>
  );
}
function WordForm({ view }: { view: Extract<View, { v: 'word' }> }) {
  const [word, setWord] = useState(view.was);
  const input = useRef<HTMLInputElement>(null);
  const { coins } = useWorld();
  useLayoutEffect(() => input.current?.select(), []);
  const clean = word.trim().toLowerCase();
  const problem = wordProblem(clean, coins, view.was);
  const save = () => {
    if (problem) return;
    setMine({ words: [...getMine().words.filter((x) => x.word !== view.was), { word: clean, action: view.action, thing: view.thing }] });
    back();
  };
  return (
    <>
      <Head title={wordWhat(view.action, view.thing)} icon="key" />
      <div className="bx-amt">
        <input
          ref={input}
          data-main
          autoFocus
          aria-label="Your short word"
          size={Math.max(2, word.length)}
          maxLength={12}
          spellCheck={false}
          autoComplete="off"
          value={word}
          onChange={(e) => setWord(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (!e.metaKey && !e.ctrlKey) save();
          }}
        />
      </div>
      <div className="bx-kvs">
        <p className="bx-problem" role="alert">
          {clean ? problem : ''}
        </p>
      </div>
      <Foot
        left={
          <span>
            <K>Esc</K>one step back
          </span>
        }
        right={
          <button type="button" className="bx-next" onClick={save}>
            Keep it <K>↵</K>
          </button>
        }
      />
    </>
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
            const a = keysOff ? undefined : items.find((x) => x.key === e.key.toUpperCase());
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
            <span className="bx-r">{a.key && !keysOff ? <K>{a.key}</K> : null}</span>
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
          ) : view.v === 'review' || view.v === 'form' ? (
            <Review spec={view.spec} />
          ) : view.v === 'words' ? (
            <Words />
          ) : (
            <WordForm view={view} />
          )}
        </Fragment>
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
