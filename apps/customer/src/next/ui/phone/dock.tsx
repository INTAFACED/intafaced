import { idea, useExample, useFirstLine } from '../first/entry.ts';
/**
 * The dock: one piece of glass under the thumb. The line that takes what you type or say, and the four rooms. When the page is pushed up it
 * draws together to one row and lets the page be seen; when the page comes down again it opens. While somebody types it grows upwards with
 * what the words mean, and the page behind it shows what they would do before anything is sent.
 */
import { composing } from '../../base/keys.ts';
import { borrowedNow } from '../../base/borrowed.ts';
import { isZero } from '../../base/dec.ts';
import { tradesHere } from '../../base/outside.ts';
import { askForTrades } from '../../base/own-line.ts';
import { FIRST_MARKET } from '../../base/play-sums.ts';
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
import type { Command, Row as Found } from '../../base/command/index.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { leads, sells } from '../columns/can.ts';
import { Face, HouseIs, Moved, Price, Sign, plain } from '../columns/kit.tsx';
import { NOTHING } from '../../base/nowhere.ts';
import { baseOf, coinOf, idOf, known, nowherePage, pageAt, type Page } from '../columns/trail.ts';
import { Drawn, ToldSum, asked, endsHere, footOf, leadsTo, titleOf, understood, useAskedTime } from '../glass/asked.tsx';
import { FIRST as RECORDED } from '../../base/recorded.ts';
import { createRoomCommand } from '../room-command.ts';
import { toOwnTrades } from '../replay/own-trades.ts';
import { GoIs } from '../glass/read-told.tsx';
import { formsOf } from '../glass/stage-ask.ts';
import { Track } from '../glass/parts.tsx';
import { useAskedMove } from '../glass/if-asked.ts';
import { DraftSum, MoneySum, WhatSum } from '../glass/sums.tsx';
import { turn } from '../glass/tuner-state.ts';
import { useWould } from '../glass/would.ts';
import { PRESSES } from './home.tsx';
import { Lens } from './lens.tsx';
import { asksMuch, fills, useKeyboard, type Open } from './opens.ts';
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
    let command!: Command;
    // Whatever the line opens, the words are gone from it, and they don't come back when it is touched again.
    const clear = (): void => {
      if (!command.read().open) command.open();
      command.type('');
    };
    const made = createRoomCommand({
      plug,
      here: () => hereRef.current,
      go: (p) => {
        open(p, 99);
        field.current?.blur();
        clear();
      },
      onColours: () => {
        field.current?.blur();
        clear();
        turn(true);
      },
      phone: true,
      own: () => {
        field.current?.blur();
        clear();
        if (tradesHere(known(plug.who.read()))) {
          askForTrades();
          open(coinOf(plug, FIRST_MARKET), 99);
        } else toOwnTrades(plug, () => walk.current('home'), true);
      },
      visit: (v, to, looking) => {
        if (v.room === 'deal') to(pageAt(v) ?? { k: 'activity' });
        else if (v.market) to(coinOf(plug, v.market));
        else if (looking && v.room !== 'money' && v.room !== 'activity' && v.room !== 'markets') return;
        else if (v.room === 'account' || v.room === 'help') to(pageAt(v) ?? { k: 'account' });
        else if (v.room === 'money') to(v.part === 'safe' ? { k: 'money' } : { k: 'worth' });
        else if (v.room === 'activity' || v.room === 'markets') to({ k: v.room });
        else if (v.room === 'desk' && v.part !== RECORDED)
          to({ k: 'told', words: 'The desk needs a big screen. Here you trade from each coin’s own page.', good: false });
        else if (v.room === 'door' || v.room === 'replay' || v.room === 'desk') {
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
    command = made.c;
    return { ...made, clear };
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
  // A limit that was asked for: what it does is read here, and one more press sets it.
  const asking = typed.open ? cmd.reads() : null;
  // ---- a sentence that was understood: one answer, and the page behind it stands as it would afterwards
  const query = typed.open && on?.id !== 'question' ? typed.text : '',
    time = useAskedTime(plug, query),
    words = useKept([typed.open, typed.text, typed.rows, time], () =>
      exact >= 0 || !typed.open ? null : asked(plug, typed.text, understood(typed.rows), typed.rows[0]),
    ),
    home = room === 'home' && !under && !covered,
    asks = useAskedMove(times.line.shows ?? plug, query),
    /** What one price does is shown on Home itself. Anywhere else it is told in words. */ shows = home && !!asks?.only,
    told = shows ? null : words;
  const move = !told && (shows || !asks?.only) ? asks : null,
    lead = useKept([on, said, told, move], () => (on && said && !told && move === null ? cmd.lead(on) : null)),
    page = lead && (lead.k === 'sure' || lead.k === 'suremoney' || lead.k === 'suresell') ? lead : null;
  /** The margin of a trade, and a coin bought or sold in words the line alone can't make an order of ("sell all my sol at 70"): the form opens with what was said in it. */
  const form = useKept([typed.open, typed.text, typed.rows, told, move, page], () =>
    typed.open && !told && move === null && !page && !understood(typed.rows)
      ? (formsOf(plug, typed.text).find((f) => !f.which && (f.deed === 'margin' || fills(f.page) || asksMuch(f, typed.text))) ?? null)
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
    if (asking) return cmd.c.submit();
    if (r?.id === 'question') return cmd.c.run(r);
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
    // What isn't offered here is never done by an Enter either.
    if (!r || endsHere(r)) return;
    const p = cmd.lead(r);
    if (p) {
      open(p, 99);
      leave();
    } else cmd.c.run(r);
  };
  // The keyboard pushes the line up instead of covering it.
  const keys = useKeyboard(),
    one = !!asking || !!told || move !== null || !!page || !!form,
    rows =
      !typed.open || !typed.text || asking
        ? []
        : one
          ? typed.rows.filter((r, i) => i !== at && r.thing.is === 'line' && !r.off).slice(0, 2)
          : onePage(
              typed.rows.filter((r) => !endsHere(r)),
              plug,
            ).slice(0, 8),
    /** Only lines stand there: with an answer above them it is no list to choose from. */ lists = !one && rows.length > 0,
    up = focus || (typed.open && !!typed.text);
  // Somebody types in a field of the page itself. Pushed up by that keyboard, the dock would cover what stands under the field.
  const away = under || (keys.types && !up && !!document.activeElement?.matches('input,textarea'));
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
        className={`dock float${away ? ' under' : ''}${up ? ' typing' : ''}`}
        inert={away}
        style={
          {
            transform: keys.lift && !away ? `translate3d(0,${-keys.lift}px,0)` : undefined,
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
              {asking ? (
                <Answer
                  title={plain(asking.title)}
                  go={plain(asking.go ?? 'Set it')}
                  press={() => cmd.c.submit()}
                  foot={
                    typed.hint ?? (asking.grave ? 'Nothing changes before you press the button.' : 'Nothing changes before you confirm it.')
                  }
                >
                  {asking.note?.split('\n').map((x) => (
                    <p key={x} className="words">
                      {plain(x)}
                    </p>
                  ))}
                </Answer>
              ) : told ? (
                <Answer
                  title={titleOf(told)}
                  go={on?.id === 'question' ? (on.acts?.[0]?.title ?? null) : (leadsTo(told)?.[0] ?? null)}
                  press={() => take(on)}
                  foot={footOf(told)}
                >
                  <GoIs.Provider value={goes}>
                    <ToldSum x={told} />
                  </GoIs.Provider>
                </Answer>
              ) : move !== null ? (
                <Answer
                  title={home ? 'Price scenario' : question(move, borrowedNow(plug) !== null)}
                  go={home ? 'Keep it so' : 'Close'}
                  press={() => take(on)}
                  foot="Nothing happens to your money. This is only a look."
                >
                  {home || under || covered ? null : on?.picture ? (
                    <Drawn of={on.picture} />
                  ) : borrowedNow(plug) ? (
                    <p>{on?.note}</p>
                  ) : (
                    <WhatSum move={move.move} />
                  )}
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
                  // Where something is lost only the button confirms: the keyboard's own Go is pressed too easily.
                  if (!e.repeat && !asking?.grave) take(on);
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
        <b className={r.tone === 'up' ? 'up' : r.tone === 'down' ? 'down' : ''}>{both?.title ?? plain(r.title)}</b>
        {r.note || r.off ? <small>{plain(r.off ?? both?.note ?? r.note)}</small> : null}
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
