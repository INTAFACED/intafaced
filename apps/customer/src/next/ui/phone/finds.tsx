/**
 * What the line of the dock finds, answers and draws. It is most of the phone's scripts and does nothing before somebody types, so its files come after
 * Home stands. It hears and draws for the dock around it: the field, its letters and the glass are there before it and stay the same ones when it comes.
 */
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type JSX,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { borrowedNow } from '../../base/borrowed.ts';
import type { Command, Row as Found } from '../../base/command/index.ts';
import { leadsThere } from '../../base/command/rows.ts';
import { STOP_ENTRY } from '../../base/command/typed.ts';
import { asksHeld, CHOICES } from '../../base/command/which.ts';
import { Nearest } from '../../base/command/nearest.tsx';
import { isZero } from '../../base/dec.ts';
import { afterNextPicture, freeMoments } from '../../base/free.ts';
import { manual } from '../../base/manual.ts';
import { NOTHING } from '../../base/nowhere.ts';
import { FIRST as RECORDED } from '../../base/recorded.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';
import { draftMarket, Face, HouseIs, Moved, Price, Sign, plain } from '../columns/kit.tsx';
import { nowhere } from '../columns/later.tsx';
import { baseOf, coinOf, idOf, known, nowherePage, pageAt, type Page } from '../columns/trail.ts';
import { question, usePriceCommand } from '../first/scenario.tsx';
import { Drawn, ToldSum, asked, endsHere, footOf, leadsTo, titleOf, understood, useAskedTime } from '../glass/asked.tsx';
import { useAskedMove } from '../glass/if-asked.ts';
import { useWinAsked } from '../rooms/payday/win-row.tsx';
import { Track } from '../glass/parts.tsx';
import { GoIs } from '../glass/read-told.tsx';
import { useSaid } from '../said.ts';
import { asksNext, formsOf } from '../glass/stage-ask.ts';
import { DraftSum, MoneySum, WhatSum } from '../glass/sums.tsx';
import { turn } from '../glass/tuner-state.ts';
import { useWould } from '../glass/would.ts';
import { toOwnTrades } from '../replay/own-trades.ts';
import { createRoomCommand } from '../room-command.ts';
import { Aged } from './aged.tsx';
import { chartSaid } from './study-said.ts';
import type { Again } from './compared.ts';
import { Answer, Ideas } from './dock-first.tsx';
import type { Line, Search } from './dock-line.ts';
import type { Room } from './dock-rooms.ts';
import { asksMuch, fills, type Open } from './opens.ts';

const LIST = 'found-lines';

export interface FindsProps {
  plug: Plug;
  open: Open;
  /** A sheet lies over it. */ under: boolean;
  covered: boolean;
  here: MarketId | null;
  room: Room;
  again: Again | null;
  visit(r: Room): void;
  line: Line;
  field: RefObject<HTMLInputElement | null>;
  veil: RefObject<HTMLDivElement | null>;
  /** Where it draws, for as long as the dock is open. */ list: HTMLDivElement | null;
  /** The dock is open. */ up: boolean;
  suggestion: string;
}
export function Finds({
  plug,
  open,
  under,
  covered,
  here,
  room,
  again,
  visit,
  line,
  field,
  veil,
  list,
  up,
  suggestion,
}: FindsProps): JSX.Element | null {
  const hereRef = useRef(here),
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
      late.drop();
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
      chart: (text) => chartSaid(plug, hereRef.current, text),
      own: () => {
        field.current?.blur();
        clear();
        toOwnTrades(plug, () => walk.current('home'), true);
      },
      visit: (v, to, looking) => {
        if (v.room === 'deal' || (v.room === 'activity' && v.part?.startsWith('closed:'))) to(pageAt(v) ?? { k: 'activity' });
        else if (v.room === 'lab') {
          if (looking) return;
          field.current?.blur();
          clear();
          house.current.leave?.(v);
        } else if (v.market) to(coinOf(plug, v.market));
        else if (looking && v.room !== 'money' && v.room !== 'activity' && v.room !== 'markets') return;
        else if (v.room === 'account' || v.room === 'help') to(pageAt(v) ?? { k: 'account' });
        else if (v.room === 'money' || v.room === 'activity' || v.room === 'markets') to({ k: v.room });
        else if (v.room === 'desk' && v.part !== RECORDED)
          to({ k: 'told', words: 'The desk needs a big screen. Here you trade from each coin’s own page.', good: false });
        else if (v.room === 'door' || v.room === 'replay' || v.room === 'follow' || v.room === 'more' || v.room === 'desk') {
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
    const late = answersLate(command);
    return { ...made, clear, late };
  }, [plug, open, field]);
  const typed = useSyncExternalStore(cmd.c.watch, cmd.c.read, cmd.c.read),
    /** Letters stand in the field that nobody has read yet: what is drawn here still answers those before them. */
    waits = useSyncExternalStore(cmd.late.watch, cmd.late.waits, cmd.late.waits),
    times = useContext(HouseIs).times!;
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
      (exact >= 0 && !asksNext(said)) || !typed.open ? null : asked(plug, typed.text, understood(typed.rows), typed.rows[0]),
    ),
    win = useWinAsked(plug, query),
    home = room === 'home' && !under && !covered,
    asks = useAskedMove(times.line.shows ?? plug, query),
    /** What one price does is shown on Home itself. Anywhere else it is told in words. */ shows = home && !!asks?.only,
    told = shows || win ? null : words;
  const move = !told && (shows || !asks?.only) ? asks : null,
    lead = useKept([on, said, told, move, !win], () => (on && said && !told && !win && move === null ? cmd.lead(on) : null)),
    page = lead && (lead.k === 'sure' || lead.k === 'suremoney' || lead.k === 'suresell') ? lead : null;
  /** The margin of a trade, and a coin bought or sold in words the line alone can't make an order of ("sell all my sol at 70"): the form opens with what was said in it. */
  const form = useKept([typed.open, typed.text, typed.rows, told, move, page, !win], () =>
    typed.open &&
    !win &&
    !told &&
    move === null &&
    !page &&
    !understood(typed.rows) &&
    !leadsThere(typed.rows[0]) &&
    typed.rows[0]?.id !== STOP_ENTRY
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
  useSaid(typed.hint, leave);
  // A page of the manual comes over the answer, and its button may go on to another room: the line must not lie over that one, nor get the keyboard back.
  useEffect(
    () =>
      manual.watch(() => {
        if (!manual.read() || !cmd.c.read().open) return;
        cmd.clear();
        field.current?.blur();
      }),
    [cmd, field],
  );
  const goes = (to: Page): void => {
    // Whoever chooses one of two goes back to the two of them.
    open(to, 99, undefined, told?.also && to.k === 'coin' ? typed.text : undefined);
    leave();
  };
  const take = (r: Found | undefined): void => {
    // Pressed on an answer to other words than those in the field: it does nothing, and the answer to these comes.
    if (cmd.late.waits()) {
      cmd.late.now();
      return cmd.c.wait();
    }
    if (asking) return cmd.c.submit();
    if (r?.id === 'question') return cmd.c.run(r);
    if (win && r === on) return goes(win.page);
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
    if (r.thing.is === 'line' && r.thing.said.draft?.do === 'open' && cmd.c.turned(r)) return cmd.c.wait();
    const p = cmd.lead(r);
    if (p) {
      open(p, 99);
      leave();
    } else cmd.c.run(r);
  };
  const other = told?.also?.[1];
  const takeOther = (): void => {
    if (cmd.late.waits()) {
      cmd.late.now();
      return cmd.c.wait();
    }
    if (other) goes(other);
  };
  // Back from one of the two they stand on its button again, and never in the field: that would bring the keyboard up.
  const stood = useRef(again);
  useOnLayout([again, told, list], () => {
    if (!again || stood.current === again || !told || !list) return;
    stood.current = again;
    if (nowhere())
      list
        .querySelector<HTMLElement>(other?.k === 'coin' && other.id === again.coin ? '[data-other]' : '.ans-go')
        ?.focus({ preventScroll: true });
  });
  const one = !!asking || !!win || !!told || move !== null || !!page || !!form,
    rows =
      !typed.open || !typed.text || asking
        ? []
        : one
          ? typed.rows
              // A move in one market also offers the line for the orders that it leaves in the other.
              .filter((r, i) => i !== at && !r.off && (r.thing.is === 'line' || (on?.id === 'moves' && r.thing.is === 'more')))
              .slice(0, 2)
          : onePage(
              typed.rows.filter((r) => !endsHere(r)),
              plug,
              // The question, and every answer to it.
            ).slice(0, typed.rows.some((r) => asksHeld(r.off)) ? CHOICES + 1 : 8),
    /** Only lines stand there: with an answer above them it is no list to choose from. */ lists = !one && rows.length > 0,
    says = typed.groups.find((g) => g.says)?.title,
    /** One of the lines has its price beside it. */ priced = rows.map((r) => r.thing).find((t) => t.is === 'market')?.market.id,
    active = lists && on ? `${LIST}-${rows.indexOf(on)}` : null;
  const press = (e: KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Where something is lost only the button confirms: the keyboard's own Go is pressed too easily.
      if (!e.repeat && !asking?.grave) take(on);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && lists && on) {
      e.preventDefault();
      // The list grows upwards from the field: the best line stands lowest, the next one above it.
      const next = rows[rows.indexOf(on) + (e.key === 'ArrowUp' ? 1 : -1)];
      if (next) cmd.c.choose(typed.rows.indexOf(next));
    }
  };
  const pressRef = useRef(press);
  useLayoutEffect(() => {
    pressRef.current = press;
  });
  // From here on the letters are the search's own. Those typed before it came are answered in the same picture.
  useLayoutEffect(
    () =>
      cmd.late.join(line, {
        clear: cmd.clear,
        asks: () => cmd.c.read().open && cmd.reads() !== null,
        press: (e) => {
          // These keys act on what the words mean, so all that was typed is read and drawn first.
          if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') flushSync(cmd.late.now);
          pressRef.current(e);
        },
      }),
    [line, cmd],
  );
  useEffect(() => rehearse([() => formsOf(plug, 'b'), () => cmd.c.rehearse('b')]), [plug, cmd]);
  // The dock was drawn before anybody knew what the words mean. What they change on its own parts is set there, so a letter still draws it only once.
  useLayoutEffect(() => {
    veil.current?.classList.toggle('clear', answers);
  }, [veil, answers, up]);
  useLayoutEffect(() => {
    put(list, { id: lists ? LIST : null, role: lists ? 'listbox' : null, 'aria-label': lists ? 'What this can mean' : null });
  }, [list, lists]);
  useLayoutEffect(() => {
    put(field.current, { 'aria-expanded': `${lists}`, 'aria-controls': lists ? LIST : null, 'aria-activedescendant': active });
  }, [field, lists, active]);
  if (!list || !up) return null;
  // Before anything is typed the dock's own ideas stand there. They stay until the first letter is answered, so that the glass never stands empty.
  if (!typed.text && !asking)
    return waits
      ? createPortal(
          <Ideas
            plug={plug}
            say={(t) => {
              line.say(t);
              field.current?.focus();
            }}
            go={(p) => {
              open(p, -1);
              field.current?.blur();
            }}
          />,
          list,
        )
      : null;
  return createPortal(
    <>
      {/* The list covers the room's own line. It grows upwards from the field, so what that line says of the prices stands right over the field, always in view. */}
      {priced ? <Aged id={priced} told /> : null}
      {asking ? (
        <Answer
          title={plain(asking.title)}
          go={plain(asking.go ?? 'Set it')}
          press={() => take(on)}
          foot={typed.hint ?? (asking.grave ? 'Nothing changes before you press the button.' : 'Nothing changes before you confirm it.')}
        >
          {asking.note?.split('\n').map((x) => (
            <p key={x} className="words">
              {plain(x)}
            </p>
          ))}
        </Answer>
      ) : win ? (
        <Answer title={win.title} go="Review" press={() => take(on)} foot="Nothing is sent yet.">
          <p className="words">{win.words}</p>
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
            page.k === 'sure' && draftMarket(plug, page.draft) ? (
              <Face of={baseOf(plug, draftMarket(plug, page.draft)!)} />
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
              {/* The prices it is spread over stand only here. */}
              {(on.id === 'moves' || page.draft.do === 'ladder') && on.note ? <p className="a-words">{plain(on.note)}</p> : null}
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
      {told?.also && other?.k === 'coin' ? <OtherRow word={told.also[0]} id={other.id} plug={plug} press={takeOther} /> : null}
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
      ) : one ? null : (
        <>
          <Nearest c={cmd.c} text={typed.text} />
          <p className="words">{typed.hint ?? (typed.loading ? 'Reading…' : `Try “${suggestion}”.`)}</p>
        </>
      )}
      {/* The list grows upwards, so this stands over it: what is missing here, or where it is. */}
      {!one && rows.length && says ? <p className="words">{says}:</p> : null}
      {/* A press that didn't count says why, also where rows stand. */}
      {rows.length && typed.hint ? (
        <p className="words" role="status">
          {typed.hint}
        </p>
      ) : null}
    </>,
    list,
  );
}
/**
 * A letter stands in the field in the very next picture, and what it means is read right after that one. Reading took longer than drawing the letter, so on a
 * cheap phone the letter used to wait for it. Of letters that come faster than they are answered only the last is.
 */
function answersLate(c: Command) {
  let text: string | null = null,
    turn = 0,
    joined = false;
  const heard = new Set<() => void>(),
    tell = (): void => {
      for (const f of Array.from(heard)) f();
    },
    waits = (): boolean => text !== null,
    drop = (): void => {
      turn++;
      if (text === null) return;
      text = null;
      tell();
    },
    now = (): void => {
      const last = text;
      if (last === null) return;
      text = null;
      c.type(last);
      // The search says nothing when it had answered these very words before.
      tell();
    },
    watch = (f: () => void): (() => void) => {
      heard.add(f);
      return () => void heard.delete(f);
    };
  const search: Search['c'] = {
    read: () => (text === null ? c.read() : { open: c.read().open, text }),
    watch: (f) => {
      const offs = [watch(f), c.watch(f)];
      return () => offs.forEach((off) => off());
    },
    open: () => c.open(),
    type: (next) => {
      // What was typed before the search came is answered in the picture in which it comes, and an empty line has nothing to read.
      if (!joined || !next) {
        c.type(next);
        return drop();
      }
      text = next;
      const mine = ++turn;
      tell();
      afterNextPicture(() => {
        if (mine === turn) now();
      });
    },
  };
  return {
    watch,
    waits,
    /** Reads what stands there at once. */ now,
    drop,
    join: (line: Line, rest: Omit<Search, 'c'>): (() => void) => {
      const off = line.join({ ...rest, c: search });
      joined = true;
      return () => {
        joined = false;
        drop();
        off();
      };
    },
  };
}
/** So long the page rests before this. */
const RESTED_MS = 1_500;
/**
 * The first letter costs what reads it several times what the next one does, because the browser prepares that code only then. So each part reads one letter
 * before anybody types, in a free moment of its own, and nobody hears what it found: a letter alone is never an order. Twice, because the browser finishes
 * its patterns at the second reading.
 */
function rehearse(parts: readonly (() => unknown)[]): () => void {
  const over = new AbortController(),
    free = freeMoments(over.signal),
    t = setTimeout(async () => {
      for (const part of [...parts, ...parts]) {
        await free();
        if (over.signal.aborted) return;
        try {
          part();
        } catch {
          // Whoever types these words hears of it where they are read.
        }
      }
      over.abort();
    }, RESTED_MS);
  return () => {
    clearTimeout(t);
    over.abort();
  };
}
function put(on: Element | null, all: Readonly<Record<string, string | null>>): void {
  for (const [name, is] of Object.entries(all))
    if (is === null) on?.removeAttribute(name);
    else on?.setAttribute(name, is);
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
/** The other one of two that were compared, with its price. */
function OtherRow({ word, id, plug, press }: { word: string; id: string; plug: Plug; press(): void }): JSX.Element {
  const a = known(plug.daily?.asset(id).read());
  return (
    <button type="button" className="fr" data-other onPointerDown={(e) => e.preventDefault()} onClick={press}>
      <Face of={a?.symbol ?? id} share={a?.group === 'stock'} />
      <span className="fn">
        <b>{word}</b>
      </span>
      {a ? (
        <span className="fp">
          <b>
            <Price id={a.main} />
          </b>
          <small>
            <Moved id={a.main} />
          </small>
        </span>
      ) : null}
    </button>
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
