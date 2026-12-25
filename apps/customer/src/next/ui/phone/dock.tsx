import { idea, useExample, useFirstLine } from '../first/entry.ts';
/**
 * The dock: one piece of glass under the thumb. The line that takes what you type or say, and the four rooms. When the page is pushed up it
 * draws together to one row and lets the page be seen; when the page comes down again it opens. While somebody types it grows upwards with
 * what the words mean, and the page behind it shows what they would do before anything is sent.
 */
import { composing } from '../../base/keys.ts';
import { isZero } from '../../base/dec.ts';
import { question, usePriceCommand } from '../first/scenario.tsx';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react';
import { Command, type Place, type Row as Found } from '../../base/command/index.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { leads, sells } from '../columns/can.ts';
import { Face, HouseIs, Moved, Price, Sign, plain } from '../columns/kit.tsx';
import { NOTHING, feesPlace } from '../../base/nowhere.ts';
import { baseOf, coinOf, idOf, known, nowherePage, pageAt, repairs, type Page } from '../columns/trail.ts';
import { ToldSum, asked, endsHere, footOf, leadsTo, titleOf, understood, useAskedTime } from '../glass/asked.tsx';
import { GoIs } from '../glass/read-told.tsx';
import { formsOf } from '../glass/stage-ask.ts';
import { Track } from '../glass/parts.tsx';
import { useAskedMove } from '../glass/if-asked.ts';
import { DraftSum, MoneySum, WhatSum } from '../glass/sums.tsx';
import { turn } from '../glass/tuner-state.ts';
import { useWould } from '../glass/would.ts';
import { PRESSES } from './home.tsx';
import { Lens } from './lens.tsx';
import { fills, useKeyboard, type Open } from './opens.ts';
import { useKept } from '../columns/kept.ts';
import { NewDot } from '../you/new-mark.tsx';

const LIST = 'found-lines';
export type Room = 'home' | 'markets' | 'money' | 'activity';
export const ROOMS: readonly (readonly [Room, string, string])[] = [
  ['home', 'Home', 'M3 8.200 9 3l6 5.200V15H3zM7.200 15v-4h3.600v4'],
  ['markets', 'Markets', 'M3 13l3.600-4.500 3 2.500L15 4M11.200 4H15v3.800'],
  ['money', 'Money', 'M3 5.500h12v8.500H3zM3 5.500 12 3v2.500M11.800 9.800h.2'],
  ['activity', 'Activity', 'M2.500 9.500h3L7.500 4l3 10 2-4.500h3'],
];

export function Dock({
  plug,
  open,
  under,
  covered,
  here,
  room,
  visit,
  near,
  box,
}: {
  plug: Plug;
  open: Open;
  /** A sheet lies over it. */ under: boolean;
  covered: boolean;
  here: MarketId | null;
  room: Room;
  visit(r: Room): void;
  near?(r: Room): void;
  box: RefObject<HTMLDivElement | null>;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null),
    hereRef = useRef(here),
    [high, setHigh] = useState(0),
    house = useRef(useContext(HouseIs)),
    walk = useRef(visit);
  hereRef.current = here;
  house.current = useContext(HouseIs);
  walk.current = visit;
  const cmd = useMemo(() => {
    let caught: Page | null = null,
      looking = false;
    // Whatever the line opens, the words are gone from it, and they don't come back when it is touched again.
    const clear = (): void => {
      if (!c.read().open) c.open();
      c.type('');
    };
    const to = (p: Page): void => {
      if (looking) caught = p;
      else {
        open(p, 99);
        field.current?.blur();
        clear();
      }
    };
    const places: Place[] = (
      [
        ['worth', 'Everything you have', 'total worth balance money', { k: 'worth' }],
        ['next', 'What comes next', 'orders stops targets waiting', { k: 'next' }],
        ['activity', 'Activity', 'history trades orders journal results pnl what happened', { k: 'activity' }],
        ['markets', 'Markets', 'prices coins', { k: 'markets' }],
        ['add', 'Add money', 'deposit receive fund', { k: 'add' }],
        ['people', 'Send money', 'pay transfer', { k: 'people' }],
        ['withdraw', 'Withdraw to your wallet', 'take out cash', { k: 'shift', from: 'trading', to: 'wallet' }],
        ['trading', 'Trading account', 'margin free', { k: 'place', where: 'trading' }],
        ['wallet', 'Your wallet', 'coins', { k: 'place', where: 'wallet' }],
        ['buy', 'Buy a coin', 'purchase', { k: 'markets', buy: true }],
        [
          'account',
          'Your account',
          'security safe devices password api keys programs alerts notices notifications settings profile who is signed in',
          { k: 'account' },
        ],
      ] as [string, string, string, Page][]
    ).map(([id, title, also, page]) => ({ id, title, also, kind: 'room' as const, go: () => to(page) }));
    // Trade on a coin's page here. The market that was open on first load may already have closed.
    places.push({
      id: 'desk',
      title: 'Trade on the phone',
      also: 'desk terminal',
      kind: 'room',
      go: () => to(coinOf(plug, hereRef.current ?? 'BTC-PERP')),
    });
    places.push({
      id: 'replay',
      title: 'Your costliest ten minutes',
      also: 'both futures replay ten minutes live twice hyperliquid worst decision',
      kind: 'room',
      go: () => {
        if (looking) return;
        field.current?.blur();
        clear();
        house.current.leave?.({ room: 'replay' });
      },
    });
    places.push({
      id: 'colours',
      title: 'Colours',
      also: 'colors tones themes look dark light corners',
      kind: 'setting',
      go: () => {
        if (looking) return;
        field.current?.blur();
        clear();
        turn(true);
      },
    });
    places.push(feesPlace((it) => to(nowherePage(it))));
    const c = new Command(plug, {
      tells: true,
      owns: true,
      here: () => hereRef.current,
      open: (m: MarketId) => to(coinOf(plug, m)),
      places,
      review: (draft) => to({ k: 'sure', draft }),
      money: (draft) => to({ k: 'suremoney', draft }),
      sale: (ask) => to({ k: 'suresell', ask }),
      told: (words, good) => to({ k: 'told', words, good }),
      person: (act) => to({ k: 'account', act }),
      visit: (v) => {
        if (v.room === 'deal') to(pageAt(v) ?? { k: 'activity' });
        else if (v.market) to(coinOf(plug, v.market));
        else if (looking && v.room !== 'money' && v.room !== 'activity' && v.room !== 'markets') return;
        else if (v.room === 'account' || v.room === 'help') to(pageAt(v) ?? { k: 'account' });
        else if (v.room === 'money') to({ k: 'worth' });
        else if (v.room === 'activity' || v.room === 'markets') to({ k: v.room });
        else if (v.room === 'desk')
          to({ k: 'told', words: 'The desk needs a big screen. Here you trade from each coin’s own page.', good: false });
        else if (v.room === 'door' || v.room === 'replay') {
          field.current?.blur();
          clear();
          house.current.leave?.(v);
        } else if (v.room === 'home') {
          field.current?.blur();
          clear();
          walk.current('home');
        } else to(nowherePage(NOTHING));
      },
    });
    const lead = (r: Found | undefined): Page | null => {
      if (!r || r.gone) return null;
      const t = r.thing;
      // A general answer is read, not run.
      if (r.id.startsWith('topic:')) {
        const x = plug.rest?.find(r.title).find((y) => `topic:${y.id}` === r.id);
        return x ? { k: 'told', words: x.text.join(' '), good: true } : null;
      }
      if (t.is === 'market') return coinOf(plug, t.market.id);
      if (t.is === 'position') return coinOf(plug, t.position.market);
      if (t.is === 'trade') return { k: 'deal', market: t.trade.market, id: t.trade.id };
      if (t.is === 'order') return { k: 'order', id: t.order.id };
      if (t.is === 'danger')
        return repairs(plug).find((x) => x.market === t.danger.market)?.page ?? (t.danger.market ? coinOf(plug, t.danger.market) : null);
      if (t.is === 'place') {
        caught = null;
        looking = true;
        try {
          t.place.go();
        } finally {
          looking = false;
        }
        return caught;
      }
      // An alert that is there already, or misses its price, opens on its own page.
      if (r.off && r.id === 'alert' && r.of?.[0]) return { k: 'alert', id: idOf(plug, r.of[0]), market: r.of[0] };
      if (r.off) return null;
      if (t.is === 'line') return t.said.draft && t.from !== 'slip' ? { k: 'sure', draft: t.said.draft, said: t.line } : null;
      const d = r.do ?? r.acts?.[0]?.do;
      if (d?.to === 'review') return { k: 'sure', draft: d.draft };
      // Looked at before it is pressed: only what leads to a page or a review. Whatever does something, such as opening the wallet, waits for the press.
      if (d?.to === 'go' && /^(money|sale|move:)/.test(r.id)) {
        looking = true;
        caught = null;
        try {
          d.run();
        } finally {
          looking = false;
        }
        return caught;
      }
      return null;
    };
    return { c, lead, clear };
  }, [plug, open]);
  const typed = useSyncExternalStore(cmd.c.watch, cmd.c.read, cmd.c.read),
    [focus, setFocus] = useState(false),
    times = useContext(HouseIs).times!;
  const { suggestion, placeholder } = useExample(plug);
  useFirstLine(plug, (text) => {
    if (!cmd.c.read().open) cmd.c.open();
    cmd.c.type(text);
    delete box.current?.dataset['small'];
  });
  // Words that are exactly the name of a page open that page, whatever else they could mean.
  const said = typed.text.trim().toLowerCase(),
    exact = said ? typed.rows.findIndex((r) => r.thing.is === 'place' && r.title.toLowerCase() === said) : -1,
    first = typed.rows.findIndex((r) => !endsHere(r)),
    at = exact >= 0 ? exact : typed.at === 0 ? Math.max(0, first) : typed.at,
    on = typed.rows[at];
  // ---- a sentence that was understood: one answer, and the page behind it stands as it would afterwards
  const time = useAskedTime(plug, typed.open ? typed.text : ''),
    words = useKept([typed.open, typed.text, typed.rows, time], () =>
      exact >= 0 || !typed.open ? null : asked(plug, typed.text, understood(typed.rows)),
    ),
    home = room === 'home' && !under && !covered,
    asks = useAskedMove(times.line.shows ?? plug, typed.open ? typed.text : ''),
    /** What one price does is shown on Home itself. Anywhere else it is told in words. */ shows = home && !!asks?.only,
    told = shows ? null : words;
  const move = !told && (shows || !asks?.only) ? asks : null,
    lead = useKept([on, said, told, move], () => (on && said && !told && move === null ? cmd.lead(on) : null)),
    page = lead && (lead.k === 'sure' || lead.k === 'suremoney' || lead.k === 'suresell') ? lead : null;
  /** The margin of a trade, and a coin bought or sold in words the line alone can't make an order of ("sell all my sol at 70"): the form opens with what was said in it. */
  const form = useKept([typed.open, typed.text, typed.rows, told, move, page], () =>
    typed.open && !told && move === null && !page && !understood(typed.rows)
      ? (formsOf(plug, typed.text).find((f) => f.deed === 'margin' || fills(f.page)) ?? null)
      : null,
  );
  const stays = usePriceCommand(times.line, move, home, () => leave());
  // Home shows the answer in its total and its line, so it comes back to them, and goes back to where it was.
  const answers = !!page || move !== null;
  useEffect(() => {
    if (!answers || room !== 'home') return;
    const el = document.querySelector<HTMLElement>('.ph .room'),
      was = el?.scrollTop ?? 0;
    if (!el || was < 8) return;
    el.scrollTo({ top: 0, behavior: 'smooth' });
    return () => {
      if (!el.querySelector('.home[data-projecting]')) el.scrollTo({ top: was, behavior: 'smooth' });
    };
  }, [answers, room]);
  const leave = (): void => {
    cmd.clear();
    field.current?.blur();
  };
  const goes = (to: Page): void => {
    open(to, 99);
    leave();
  };
  const take = (r: Found | undefined): void => {
    if (told && r === on) {
      const to = leadsTo(told);
      if (to) goes(to[1]);
      return;
    }
    if (move !== null && r === on) {
      stays.current = home;
      leave();
      return;
    }
    if (form && r === on) {
      goes(form.page);
      return;
    }
    if (!r) return;
    const p = cmd.lead(r);
    if (p) {
      open(p, 99);
      leave();
    } else cmd.c.run(r);
  };
  // The keyboard pushes the line up instead of covering it.
  const keys = useKeyboard(),
    one = !!told || move !== null || !!page || !!form,
    rows =
      !typed.open || !typed.text
        ? []
        : one
          ? typed.rows.filter((r, i) => i !== at && r.thing.is === 'line' && !r.off).slice(0, 2)
          : onePage(
              typed.rows.filter((r) => !endsHere(r)),
              plug,
            ).slice(0, 8),
    /** Only lines stand there: with an answer above them it is no list to choose from. */ lists = !one && rows.length > 0,
    up = focus || (typed.open && !!typed.text);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) {
      setHigh(0);
      return;
    }
    const read = (): void => setHigh(el.offsetHeight + 11);
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, [up]);
  const now = ROOMS.findIndex(([r]) => r === room),
    wake = (): void => {
      delete box.current?.dataset['small'];
    };
  return (
    <>
      <div
        className={`found-veil${up ? ' on' : ''}${answers ? ' clear' : ''}`}
        onPointerDown={(e) => e.preventDefault()}
        // On the whole press, not on its beginning: gone by the end of it, it would let the press through to what lies under it.
        onClick={leave}
      />
      <div
        className={`dock float${under ? ' under' : ''}${up ? ' typing' : ''}`}
        inert={under}
        style={
          {
            transform: keys.lift ? `translate3d(0,${-keys.lift}px,0)` : undefined,
            '--see': `${keys.see || innerHeight}px`,
            '--high': `${high}px`,
            '--at': now,
          } as CSSProperties
        }
      >
        <Lens covered={covered} />
        {up ? (
          <div className="found nodrag">
            <div className="found-in" ref={list} {...(lists ? { id: LIST, role: 'listbox', 'aria-label': 'What this can mean' } : {})}>
              {told ? (
                <Answer title={titleOf(told)} go={leadsTo(told)?.[0] ?? null} press={() => take(on)} foot={footOf(told)}>
                  <GoIs.Provider value={goes}>
                    <ToldSum x={told} />
                  </GoIs.Provider>
                </Answer>
              ) : move !== null ? (
                <Answer
                  title={home ? 'Price scenario' : question(move)}
                  go={home ? 'Keep it so' : 'Close'}
                  press={() => take(on)}
                  foot="Nothing happens to your money. This is only a look."
                >
                  {home || under || covered ? null : <WhatSum move={move.move} />}
                </Answer>
              ) : page && on ? (
                <Answer
                  face={
                    page.k === 'sure' && 'market' in page.draft && page.draft.market ? (
                      <Face of={baseOf(plug, page.draft.market)} />
                    ) : page.k === 'suresell' ? (
                      <Face of={page.ask.asset} />
                    ) : (
                      <RowFace r={on} />
                    )
                  }
                  title={plain(on.title)}
                  go="Review"
                  press={() => take(on)}
                  foot="Nothing is sent yet."
                >
                  {page.k === 'sure' ? (
                    <>
                      <After />
                      <DraftSum draft={page.draft} />
                    </>
                  ) : (
                    <MoneySum page={page} />
                  )}
                </Answer>
              ) : form ? (
                <Answer
                  face={form.asset ? <Face of={form.asset.symbol} share={form.asset.group === 'stock'} /> : undefined}
                  title={form.title}
                  go={form.verb}
                  press={() => take(on)}
                  foot="Nothing is sent yet."
                >
                  <p className="words">{form.note}</p>
                </Answer>
              ) : null}
              {rows.length ? (
                rows.map((r, i) => (
                  <FoundRow
                    key={r.id}
                    id={lists ? `${LIST}-${i}` : undefined}
                    r={r}
                    both={bothOf(plug, r)}
                    on={!one && r === on}
                    press={() => take(r)}
                  />
                ))
              ) : one ? null : typed.text ? (
                <p className="words">{typed.hint ?? (typed.loading ? 'Reading…' : `Try “${suggestion}”.`)}</p>
              ) : (
                <Ideas
                  plug={plug}
                  say={(t) => {
                    if (!cmd.c.read().open) cmd.c.open();
                    cmd.c.type(t);
                    field.current?.focus();
                  }}
                  go={(p) => {
                    open(p, -1);
                    field.current?.blur();
                  }}
                />
              )}
            </div>
          </div>
        ) : null}
        <label className="say">
          <Sign of="find" />
          <span className="type">
            <input
              ref={field}
              value={typed.text}
              enterKeyHint="go"
              data-open=""
              placeholder={placeholder}
              aria-label="Search or say what to do"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onFocus={() => {
                setFocus(true);
                if (cmd.c.read().open) return;
                cmd.c.open();
                // What was done a moment ago would stand here unmarked, and the next words would be typed behind it.
                if (cmd.c.read().text) cmd.c.type('');
              }}
              onBlur={() => setTimeout(() => setFocus(false), 60)}
              onChange={(e) => {
                if (!cmd.c.read().open) cmd.c.open();
                cmd.c.type(e.target.value);
              }}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={lists}
              aria-controls={lists ? LIST : undefined}
              aria-activedescendant={lists && !one && on ? `${LIST}-${rows.indexOf(on)}` : undefined}
              onKeyDown={(e) => {
                // The keyboard uses arrows and Enter to choose characters while composing.
                if (composing(e.nativeEvent)) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!e.repeat) take(on);
                } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && lists && !one && on) {
                  e.preventDefault();
                  // The list grows upwards from the field: the best line stands lowest, the next one above it.
                  const next = rows[rows.indexOf(on) + (e.key === 'ArrowUp' ? 1 : -1)];
                  if (next) cmd.c.choose(typed.rows.indexOf(next));
                }
              }}
            />
          </span>
          {typed.text ? (
            <button
              type="button"
              className="clear"
              aria-label="Clear"
              // The field keeps its keyboard, and a press without a finger clears as well.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                cmd.c.type('');
                field.current?.focus();
              }}
            >
              <Sign of="shut" />
            </button>
          ) : null}
        </label>
        <nav className="rooms" aria-label="Rooms">
          <i />
          {ROOMS.map(([r, w, d], i) => (
            <button
              key={r}
              type="button"
              aria-current={r === room ? 'page' : undefined}
              style={{ '--i': i } as CSSProperties}
              onPointerEnter={near ? () => near(r) : undefined}
              onPointerDown={near ? () => near(r) : undefined}
              onFocus={near ? () => near(r) : undefined}
              onClick={() => {
                if (r === room && box.current?.dataset['small'] !== undefined) wake();
                else {
                  wake();
                  visit(r);
                }
              }}
            >
              <svg viewBox="0 0 18 18" aria-hidden>
                <path d={d} />
              </svg>
              {r === 'home' && room !== 'home' ? <NewDot /> : null}
              <small>{w}</small>
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}

/** The coin and its future have one page here, so they are one line. */
const isOf = (plug: Plug, r: Found): string | null => (r.thing.is === 'market' ? idOf(plug, r.thing.market.id) : null);
const onePage = (all: readonly Found[], plug: Plug): Found[] =>
  all.filter((r, i) => isOf(plug, r) === null || all.findIndex((x) => isOf(plug, x) === isOf(plug, r)) === i);
/** What that line says when both are on its page: neither of the two alone. */
function bothOf(plug: Plug, r: Found): { title: string; note: string } | undefined {
  if (r.thing.is !== 'market') return undefined;
  const { name, base, kind, id } = r.thing.market,
    page = idOf(plug, id),
    both = known(plug.markets.read())?.some((m) => m.base === base && m.kind !== kind && idOf(plug, m.id) === page);
  return both ? { title: base, note: `${name && name !== base ? `${name}, ` : ''}coin and future` } : undefined;
}

/** Before anything is typed: the four things done most, and what one could say, with the person's own coins and people in it. */
function Ideas({ plug, say, go }: { plug: Plug; say(t: string): void; go(p: Page): void }): JSX.Element {
  const lines = useMemo(() => {
    const trade = [...(known(plug.positions.read()) ?? [])].sort((a, b) => Number(b.value) - Number(a.value))[0],
      coin = [...(known(plug.holdings.read()) ?? [])]
        .filter((h) => {
          const x = h.asset === 'USDC' ? null : known(plug.daily?.asset(h.asset).read());
          return !!x && sells(plug, x, [h]);
        })
        .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0))[0],
      who = known(plug.money?.people.read())?.find((x) => x.name)?.name,
      quote = known(plug.quotes.read())?.['BTC-PERP']?.mark,
      out: [string, string][] = [];
    if (trade) out.push(['can I walk away?', 'check your exits'], ['what if everything falls 10%', 'see where each trade ends']);
    else if (idea(plug)) out.push([idea(plug)!, 'size from what you could lose']);
    if (trade) out.push([`close half of ${baseOf(plug, trade.market).toLowerCase()}`, 'a part of your trade']);
    if (who) out.push([`send 20 to ${who.toLowerCase()}`, 'money to a person']);
    if (coin) out.push([`sell half of my ${(coin.name ?? coin.asset).toLowerCase()}`, 'a coin you own']);
    if (quote) out.push([`tell me when btc hits ${Math.round((Number(quote) * 1.04) / 500) * 500}`, 'an alert']);
    const ask = known(plug.rest?.asks.read())?.find((x) => /fees|liquidation/i.test(x));
    out.push(ask ? [ask.replace(/\?$/, '').toLowerCase(), 'a question about your money'] : ['nvidia', 'any coin, share or metal']);
    return out;
  }, [plug]);
  return (
    <>
      <div className="quick">
        {PRESSES.filter(([, , p]) => leads(plug, p)).map(([w, s, p]) => (
          <button key={w} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => go(p)}>
            <Sign of={s} />
            {w}
          </button>
        ))}
      </div>
      {lines.map(([t, w]) => (
        <button key={t} type="button" className="fr idea" onPointerDown={(e) => e.preventDefault()} onClick={() => say(t)}>
          <Sign of="go" />
          <span className="fn">
            <b>{t}</b>
            <small>{w}</small>
          </span>
        </button>
      ))}
    </>
  );
}
/** What the sentence means, in its own few figures. The one bright press leads to the review, never past it. */
function Answer({
  face,
  title,
  go,
  press,
  foot,
  children,
}: {
  face?: ReactNode;
  title: string;
  go: string | null;
  press(): void;
  foot: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="ans">
      <div className="ans-top">
        {face}
        <b>{title}</b>
        {go ? (
          <button type="button" className="ans-go" onPointerDown={(e) => e.preventDefault()} onClick={press}>
            {go}
          </button>
        ) : null}
      </div>
      {children}
      {foot ? <p className="ans-foot">{foot}</p> : null}
    </div>
  );
}
/** The trade as it would stand between its stop and its target. */
function After(): JSX.Element | null {
  const id = useWould((t) => t.trades.keys().next().value ?? null),
    t = useWould((x) => (id ? (x.trades.get(id) ?? null) : null));
  if (!id || !t || isZero(t.size) || (!t.stop && !t.target)) return null;
  return (
    <div className="ans-track">
      <Track id={id} would={t} />
    </div>
  );
}
function RowFace({ r }: { r: Found }): JSX.Element {
  const t = r.thing,
    m = 'market' in t ? t.market : null;
  return m ? (
    <Face of={m.base} share={m.group === 'stock'} />
  ) : (
    <Sign
      of={
        /^(money|sale|move)/.test(r.id)
          ? 'between'
          : /alert/i.test(r.title)
            ? 'bell'
            : t.is === 'line'
              ? 'check'
              : t.is === 'place'
                ? 'go'
                : 'line'
      }
    />
  );
}
function FoundRow({
  id,
  r,
  both,
  on,
  press,
}: {
  id: string | undefined;
  r: Found;
  both: { title: string; note: string } | undefined;
  on: boolean;
  press(): void;
}): JSX.Element {
  const t = r.thing;
  return (
    <button
      type="button"
      // One of a list only where they are one: beside an answer each is a button.
      {...(id ? { id, role: 'option', 'aria-selected': on } : {})}
      aria-disabled={!!r.off || undefined}
      className={`fr${on ? ' on' : ''}${r.off ? ' off' : ''}${on && r.wait ? ' whole' : ''}`}
      onPointerDown={(e) => e.preventDefault()}
      onClick={press}
    >
      <RowFace r={r} />
      <span className="fn">
        <b className={r.tone === 'up' ? 'up' : r.tone === 'down' ? 'down' : ''}>{both?.title ?? r.title}</b>
        {r.note || r.off ? <small>{r.off ?? both?.note ?? r.note}</small> : null}
      </span>
      {t.is === 'market' ? (
        <span className="fp">
          <b>
            <Price id={t.market.id} />
          </b>
          <small>
            <Moved id={t.market.id} />
          </small>
        </span>
      ) : null}
    </button>
  );
}
