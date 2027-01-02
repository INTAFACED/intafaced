/**
 * The way around, for whoever is new here: a small welcome over their desk grows into a window, a few short films in it show what the app does, and the
 * window becomes the desk. They read and watch; nothing is asked of them. The films play by themselves, and everything beside them is real: the words, the
 * steps, how far they are and the buttons follow the film's own clock. Continue, Back, Skip, each step, the arrow keys, Space and Escape work at any moment,
 * also while a film is still coming or never comes.
 */
import { MARKETS } from '../first/words.ts';
import { pageZoom } from '../../base/page-zoom';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type JSX,
  type SetStateAction,
} from 'react';
import { around } from '../../base/around.ts';
import { Feedback } from '../../base/feedback.tsx';
import { isSearchKey, writesLetter, type Entry } from '../../base/desk-entry.ts';
import { cap, isApple } from '../../base/keys.ts';
import { pageSize } from '../../base/size.ts';
import { away } from '../../base/windows.ts';
import { calm, deskComes, deskHere, grows, stands } from './grow.ts';
import { fresh, type Prices } from './fresh.ts';
import { heldIn, holds, types, type Held, type Typed } from './held.ts';
import { says } from './says.ts';
import { again, comes, fails, film, forget, offered, only } from './film.ts';
import { ahead, answers, carries, enters, grows as opensWide, wideWelcome, type Ahead as Soft, type Way } from './entrance.ts';
import desk from './desk.webp?url';
import type { Ahead } from './first.ts';
import { PAGES, type Film as Reel, type Page, type Try } from './pages.ts';
import './first.css';
import './entrance.css';
import './around.css';

const [W, H] = [1060, 722],
  /** The part of the window's height that it takes. */ TALL = 0.802,
  /** On a plain screen a dot is large, so the window may be too. On a sharp one it stays small and finely drawn. */ MOST = {
    sharp: 1,
    plain: 1.35,
  },
  ROUND = 12;
/** What was said of the example is gone after so long, and their desk comes. */
const ENDS_MS = 130;
/** So long nobody wonders where their desk is. Then the window says it. */
const SAYS_MS = 400;
/** Whoever types waits for the line and not for their desk, which goes on filling up behind it. */
const TYPES_MS = 400;
/** So long nobody is kept waiting for a film: then all of its words are there to read. It still begins the moment it is here. */
const PATIENCE_MS = 3_500,
  /** After so long its finished picture stands there too. */ GIVES_UP_MS = 20_000,
  /** So long a film that is here may take to begin. Then its other file is tried. */ STUCK_MS = 9_000;

/** The page where the search line can be tried. */
const TRIED = PAGES.findIndex((one) => one.tries) + 1;
const cut = (v: number): number => Math.min(1, Math.max(0, v)),
  span = (t: number, a: number, b: number): number => cut((t - a) / (b - a)),
  soft = (k: number): number => k * k * (3 - 2 * k);
export const large = (): number => {
  const most = devicePixelRatio < 1.5 ? MOST.plain : MOST.sharp;
  return Math.min(most, (innerWidth - 32) / W, Math.max((innerHeight * TALL) / H, Math.min(1, (innerHeight - 52) / H)));
};
const placeOf = (el: Element): { x: number; y: number; w: number; h: number } => {
  const { x, y, width: w, height: h } = el.getBoundingClientRect();
  return { x, y, w, h };
};
const watchSize = (tell: () => void): (() => void) => {
  addEventListener('resize', tell);
  const off = pageSize.watch(tell);
  return () => {
    removeEventListener('resize', tell);
    off();
  };
};
/** A film, after the pictures of its own page and of the one they go on to. */
const brings = (one: Page['film']): Promise<string> => {
  const at = PAGES.findIndex((page) => page.film === one);
  return film(
    one,
    PAGES.slice(at, at + 2).map((page) => page.film),
  );
};
/** The page is drawn at a size of its own; the window is measured in points of the screen. */
const pageIs = pageZoom;

/** The words turn softly from “all to read” to “this one now”. */
function eases(root: HTMLElement | null): void {
  root?.classList.add('eases');
  setTimeout(() => root?.classList.remove('eases'), 500);
}
/** How each kind of key comes and goes, in seconds: as those in the films do. */
const COMES = { over: [0.16, 0.24], pressed: [0.12, 0.2], field: [0.12, 0.12] } as const;
/** The keys over the film, moved by its clock. `t` null: its finished picture stands there. */
function presses(root: HTMLElement | null, keys: Page['keys'], t: number | null): void {
  root?.querySelectorAll<HTMLElement>('.ar-keys').forEach((el, i) => {
    const { as, seen } = keys![i]!,
      now = t ?? Infinity,
      [from, to] = seen.findLast(([first]) => now >= first) ?? [Infinity, Infinity],
      [quick, slow] = COMES[as],
      much = soft(span(now, from, from + quick)) * (to === Infinity ? 1 : 1 - soft(span(now, to - slow, to))),
      since = now - from - quick,
      down = span(since, 0, 0.06) * (1 - span(since, 0.16, 0.3));
    el.style.opacity = from === Infinity ? '0' : String(much);
    if (as === 'over') el.style.transform = `scale(0.7647) translateY(${2 * down}px) scale(${1 - 0.04 * down})`;
    else if (as === 'pressed') el.style.transform = `translateY(${from === Infinity ? 0 : 5 * (1 - much)}px)`;
  });
}
/** What the film's clock says to the steps under it. `t` null: no film runs, so all of them are there to read, and `asked` is the one they pressed. */
function tells(root: HTMLElement | null, page: Page, t: number | null, asked: number | null = null): void {
  const all = root?.querySelectorAll<HTMLElement>('.ar-steps > button');
  all?.forEach((one, i) => {
    const { from, to } = page.steps[i]!,
      [line, title, words] = [one.querySelector('u')!, one.querySelector('b')!, one.querySelector('span')!],
      last = i === all.length - 1,
      on =
        t === null
          ? asked === null || asked === from
            ? 1
            : 0.6
          : soft(span(t, i ? from - 0.12 : -1, i ? from + 0.2 : 0)) * (last ? 1 : 1 - soft(span(t, to - 0.12, to + 0.2)));
    line.style.transform = `scaleX(${t === null ? Number(asked === from) : span(t, from, to)})`;
    line.style.opacity = t !== null && t >= to && !last ? '0.45' : '1';
    title.style.opacity = String(0.55 + 0.45 * on);
    words.style.opacity = String(on);
    words.style.transform = `translateY(${(1 - on) * 3}px)`;
    const now = t === null ? asked === from : t >= from && (t < to || last);
    if (now !== (one.ariaCurrent === 'step')) one.ariaCurrent = now ? 'step' : null;
  });
}

type Stands = 'waits' | 'runs' | 'rests' | 'still';
interface Hand {
  /** Plays from here on. */ from(at: number): void;
  /** The next step, or the one before. False: there is none. */ step(by: 1 | -1): boolean;
  /** Stops and goes on. */ turn(): void;
  /** Its finished picture stands there. */ rests(): boolean;
  /** Shows that one now. */ ends(): void;
}
/** Fulfilled once the film's picture from `at` on is really drawn, not only asked for. */
const drawnFrom = (v: HTMLVideoElement, at: number): Promise<void> =>
  new Promise((ok) => {
    if (!v.requestVideoFrameCallback) return ok();
    // A browser that never says so must not hold the film back.
    const late = setTimeout(ok, 1_000),
      look: VideoFrameRequestCallback = (_, { mediaTime }) => {
        // What was still on its way from the place it stood at before.
        if (mediaTime < at - 0.1 || mediaTime > at + 1.5) return void v.requestVideoFrameCallback(look);
        clearTimeout(late);
        ok();
      };
    v.requestVideoFrameCallback(look);
  });
/** One page's film. `still`: its finished picture stands in for it, because none has come, or none is wanted here. */
function Film({
  page,
  reel,
  wanted: called,
  on,
  under,
  holds,
  opens,
  drawn,
  covers,
  hand,
  words,
  asks,
  goesOn,
  waits,
  rested,
  own,
}: {
  page: Page;
  reel: Reel;
  /** They go to this page: it says so (`drawn`) once its picture can be drawn. */ wanted: boolean;
  /** Its picture is the one that is seen, over all others. */ on: boolean;
  /** Its picture stays whole under the one that comes, until that one has covered it. */ under: boolean;
  /** It isn't seen whole yet, or they go on from here: it stands still on the picture it shows. */ holds: boolean;
  /** Where in the page before it began, null for a quiet change, `at once` where nobody would see one. Asked once, when it comes. */
  opens: () => Try['at'] | 'at once' | null;
  drawn: (page: string) => void;
  /** It has covered the one before it. */ covers: () => void;
  hand: { current: Hand | null };
  /** Its own words under it. */ words: (page: string) => HTMLElement | null;
  /** Which page has a film that could play and doesn't. */ waits: Dispatch<SetStateAction<string | null>>;
  /** The page whose finished picture stands there. */ rested: Dispatch<SetStateAction<string | null>>;
  /** They press an answer in its finished picture. */ asks: (words: string) => void;
  /** They press the answer that the next page gives. */ goesOn: () => void;
  own: boolean;
}): JSX.Element {
  const video = useRef<HTMLVideoElement>(null),
    pictures = useRef<HTMLDivElement>(null),
    [stands, is] = useState<Stands>(comes() ? 'waits' : 'still'),
    [shown, show] = useState(false),
    /** The picture on which a film broke off, until another one goes on from there. */ broke = useRef<HTMLCanvasElement>(null),
    [halfway, isHalfway] = useState(false),
    /** From where it is to play, until that picture is drawn. */ wanted = useRef<number | null>(null),
    paused = useRef(false),
    /** It may not run now, whatever was asked for a moment ago. */ halts = useRef(false);
  const tell = useCallback(
    (t: number | null, asked?: number) => {
      tells(words(page.id), page, t, asked);
      presses(pictures.current, page.keys, t);
    },
    [page, words],
  );
  useEffect(() => {
    if (!called || on) return;
    let off = false;
    const all = [...pictures.current!.querySelectorAll('img')].slice(...(comes() ? [0, 1] : [1, 2])),
      there = (): void => void (off || drawn(page.id));
    Promise.race([Promise.all(all.map((one) => one.decode())), new Promise((late) => setTimeout(late, 1_200))]).then(there, there);
    return () => {
      off = true;
    };
  }, [called, on, drawn, page]);

  // It comes over the one before it: quietly, or out of the place in it that it goes on from. Only then may that one change.
  const comesOver = useEffectEvent((): (() => void) => {
    const from = opens();
    if (from === 'at once' || calm()) {
      covers();
      return () => undefined;
    }
    const run = from
      ? pictures.current!.animate(
          [
            {
              transform: `translate(${from[0]}px, ${from[1]}px) scale(${from[2] / 1040})`,
              opacity: 0,
              borderRadius: '24px',
              boxShadow: '0 0 0 2px rgba(200, 232, 214, 0.5), 0 40px 120px rgba(0, 0, 0, 0.7)',
            },
            { opacity: 1, offset: 0.24 },
            { transform: 'none', opacity: 1, borderRadius: '12px', boxShadow: '0 0 0 0 rgba(200, 232, 214, 0), 0 0 0 rgba(0, 0, 0, 0)' },
          ],
          { duration: 600, easing: 'cubic-bezier(0.32, 0.72, 0.18, 1)' },
        )
      : pictures.current!.animate({ opacity: [0, 1] }, { duration: 260, easing: 'ease-out' });
    let off = false;
    void run.finished.then(
      () => void (off || covers()),
      () => undefined,
    );
    return () => {
      off = true;
      run.cancel();
    };
  });
  useLayoutEffect(() => (on ? comesOver() : undefined), [on]);

  const turns = useRef(0),
    waited = useRef<ReturnType<typeof setTimeout>[]>([]),
    waitsNoMore = useCallback((): void => waited.current.splice(0).forEach(clearTimeout), []);
  /** No film: its finished picture, and all of its words. */
  const rest = useCallback(
    (at: number): void => {
      waitsNoMore();
      wanted.current = null;
      show(false);
      isHalfway(false);
      is('still');
      tell(null, at || undefined);
    },
    [tell, waitsNoMore],
  );
  const plays = useEffectEvent(async (at: number) => {
    const v = video.current;
    if (!v) return;
    waitsNoMore();
    wanted.current = at;
    paused.current = false;
    const turn = ++turns.current,
      mine = (): boolean => video.current === v && turns.current === turn && wanted.current === at,
      late = (ms: number, then: () => void): void =>
        void waited.current.push(setTimeout(() => void (mine() && !halts.current && !away() && then()), ms));
    // It is still on its way: they read, and it begins by itself the moment it is here.
    if (!v.src) {
      is('waits');
      tell(at);
      late(PATIENCE_MS, () => tell(null, at || undefined));
      late(GIVES_UP_MS, () => is('still'));
    }
    try {
      const src = await brings(reel);
      if (!mine()) return;
      waitsNoMore();
      if (!v.src) v.src = src;
      if (Math.abs(v.currentTime - at) > 0.02) v.currentTime = at;
      if (halts.current || away()) return;
      late(STUCK_MS, () => breaks(at));
      const there = drawnFrom(v, at);
      await v.play();
      await there;
      if (!mine() || halts.current) return;
      waitsNoMore();
      wanted.current = null;
      eases(words(page.id));
      show(true);
      is('runs');
    } catch {
      // Held on its way, it goes on from there. A film that broke says so itself (`onError`). Else it didn't come, or this browser plays nothing unasked.
      if (!mine() || halts.current || away() || v.error) return;
      rest(at);
    }
  });
  /** It broke, or never begins: the other file of it from the same second on, else its finished picture. */
  const breaks = useEffectEvent((at: number) => {
    const v = video.current!,
      last = broke.current!;
    wanted.current = null;
    if (shown && v.videoWidth) {
      last.width = v.videoWidth;
      last.height = v.videoHeight;
      last.getContext('2d')?.drawImage(v, 0, 0);
      isHalfway(true);
    }
    v.removeAttribute('src');
    show(false);
    if (on && fails(reel)) return void plays(at);
    rest(at);
  });
  const done = stands === 'still' || (stands === 'rests' && !paused.current);
  // What is said of the finished picture is said until another page has the word.
  useLayoutEffect(() => {
    if (on) rested((was) => (done ? page.id : was === page.id ? null : was));
  }, [on, done, page, rested]);
  const stops = useEffectEvent(() => {
    paused.current = true;
    video.current?.pause();
    is('rests');
  });

  // Its turn: it plays from the start. When its turn is over it stands still, and nothing about it changes while it can be seen.
  useLayoutEffect(() => {
    if (!on) return;
    const v = video.current;
    if (!comes()) {
      is('still');
      tell(null);
      return;
    }
    tell(0);
    void plays(0);
    return () => {
      // They went on: it isn't waited for any more.
      waitsNoMore();
      wanted.current = null;
      v?.pause();
    };
  }, [on, tell, waitsNoMore]);
  // Out of sight its first picture lies over it. The film itself is taken back only when it plays again, unseen until its first picture is drawn.
  useLayoutEffect(() => {
    if (on || under) return;
    show(false);
    isHalfway(false);
    is(comes() ? 'waits' : 'still');
  }, [on, under]);
  const goes = useEffectEvent(() => {
    const v = video.current;
    if (wanted.current !== null) void plays(wanted.current);
    else if (v?.src && !paused.current && !v.ended && stands === 'runs') void v.play().catch(() => undefined);
  });
  useLayoutEffect(() => {
    if (!on || !holds) return;
    halts.current = true;
    video.current?.pause();
    return () => {
      halts.current = false;
    };
  }, [on, holds]);
  // They stay after all.
  const held = useRef(false);
  useEffect(() => {
    if (on && held.current && !holds) goes();
    held.current = holds;
  }, [on, holds]);

  // Nobody looks: it waits for them.
  useEffect(() => {
    if (!on) return;
    const look = (): void => {
      if (away()) video.current?.pause();
      else if (!halts.current) goes();
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [on]);

  // The words go by the picture that is drawn, never by one that was only asked for.
  useEffect(() => {
    if (!on || holds || stands !== 'runs') return;
    let next = 0;
    const draw = (): void => {
      const v = video.current;
      if (v && !v.seeking) tell(v.currentTime);
      next = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(next);
  }, [on, holds, stands, tell]);

  useLayoutEffect(() => {
    if (!on) return;
    hand.current = {
      from(at) {
        if (again(reel)) void plays(at);
        else rest(at);
      },
      step(by) {
        const v = video.current,
          t = v?.src ? v.currentTime : 0,
          now = page.steps.findLastIndex((one) => t >= one.from - 0.01),
          // Back begins the step anew, unless it has only just begun.
          to = by > 0 ? now + 1 : t - (page.steps[now]?.from ?? 0) > 1.2 ? now : now - 1,
          step = page.steps[to];
        if (!step || stands === 'still' || (by > 0 && v?.ended)) return false;
        void plays(step.from);
        return true;
      },
      rests: () => stands === 'still' || (stands === 'rests' && !paused.current),
      turn() {
        const v = video.current;
        if (stands === 'runs' && v && !v.ended) stops();
        else this.from(v?.src && !v.ended && paused.current ? v.currentTime : 0);
      },
      ends() {
        const v = video.current;
        if (stands === 'still' || (stands === 'rests' && !paused.current)) return;
        if (!v?.src || !shown || !(v.duration > 0)) return rest(0);
        waitsNoMore();
        wanted.current = null;
        paused.current = false;
        v.pause();
        v.currentTime = v.duration;
        is('rests');
        tell(Infinity);
      },
    };
  }, [on, hand, page, reel, rest, shown, stands, tell, waitsNoMore]);

  // A film that waits is offered, except where none of ours ever plays. One that was seen to its end is played again by its steps.
  const offers = on && (stands === 'still' || (stands === 'rests' && paused.current)) && offered(reel);
  useEffect(() => {
    waits((was) => (offers ? page.id : was === page.id ? null : was));
  }, [offers, page, waits]);
  return (
    <div ref={pictures} className={on ? 'ar-film on' : under ? 'ar-film under' : 'ar-film'} inert={!on || holds}>
      {/* Drawn in the same moment as the page around it, never a moment after. */}
      <img className="shown" src={reel.first} alt="" draggable={false} decoding="sync" />
      <img className={stands === 'still' ? 'shown' : ''} src={reel.last} alt="" draggable={false} decoding="sync" />
      <canvas ref={broke} className={halfway ? 'shown' : ''} width={1} height={1} />
      <video
        ref={video}
        className={shown && stands !== 'still' ? 'shown' : ''}
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        role="img"
        aria-label={page.shows}
        onClick={() => hand.current?.turn()}
        onEnded={() => {
          tell(Infinity);
          is('rests');
        }}
        onError={() => {
          const v = video.current;
          if (!v?.src) return;
          breaks(wanted.current ?? v.currentTime);
        }}
      />
      {page.keys?.map(({ names, as, at: [left, top] }, i) => (
        <div key={i} className={`ar-keys ${as}`} style={{ left, top }} hidden={as === 'over' && isApple()} aria-hidden>
          {names.map((one) => (
            <i key={one}>{cap(one)}</i>
          ))}
        </div>
      ))}
      {on && done
        ? page.tries?.map(({ words: one, at, own: theirs, ...rest }) => {
            // Without trades of their own there is no answer to give: the next page shows it.
            const there = theirs && !own;
            return (
              <button
                key={one}
                type="button"
                className="ar-answer"
                aria-label={there ? `${one}: go on to Home` : one ? fresh({ words: one, at, ...rest }) : 'Search'}
                style={{ left: at[0], top: at[1], width: at[2], height: at[3] }}
                onClick={() => (there ? goesOn() : asks(one))}
              />
            );
          })
        : null}
    </div>
  );
}

const Plays = (): JSX.Element => (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden>
    <path d="M3.5 2v8l6-4z" />
  </svg>
);
/**
 * `own`: somebody is signed in, so what asks about their own trades has an answer. `prices`: what the examples to press are worked out from. `entry`: what they
 * typed for the search before any of this stood.
 */
export default function Around({ own = false, prices, entry }: { own?: boolean; prices?: Prices; entry?: Entry | null }): JSX.Element {
  const is = useSyncExternalStore(around.watch, around.read),
    big = useSyncExternalStore(watchSize, large),
    page = useSyncExternalStore(watchSize, pageIs),
    [at, turnTo] = useState(() => Math.min(around.begins(), PAGES.length)),
    [opens, open] = useState(false),
    /** It takes a moment longer, and the window says so. */
    [long, isLong] = useState(false),
    root = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLDivElement>(null),
    films = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null),
    hello = useRef<HTMLElement>(null),
    pages = useRef<HTMLElement>(null),
    /** The way in, and page 1's first picture out of focus: the window opens on it. */
    way = useRef<Way | null>(null),
    blurs = useRef<Soft | null>(null),
    hand = useRef<Hand | null>(null),
    small = at === 0,
    /** The page whose finished picture stands there. */
    [rested, rest] = useState<string | null>(null),
    [waiting, offer] = useState<string | null>(null),
    /**
     * `seen`: the page whose picture stands there. It becomes the one they go to (`at`) once that one can be drawn, and the words, the steps, the dots and the
     * button change with it, in the same moment. `under`: the one before it, whole and still until it is covered. One change is over before another begins.
     */
    [{ seen, under }, see] = useState<{ seen: number; under: number | null }>({ seen: at, under: null }),
    [ready, drawn] = useState<string | null>(null),
    covers = useCallback(() => see((was) => (was.under === null ? was : { ...was, under: null })), []),
    /** They have pressed, and the picture isn't there yet. */
    goesTo = at !== seen,
    /** The page that the window speaks of. */
    told = PAGES[(seen || at) - 1];
  if (at && goesTo && under === null && ready === PAGES[at - 1]!.id) see({ seen: at, under: seen });

  useEffect(() => around.at(at), [at]);
  useEffect(() => forget, []);
  // The film of the page that comes next is fetched while this one plays, and that of the first page during the welcome.
  useEffect(() => {
    if (!comes()) return;
    const next = PAGES[at]?.film,
      now = PAGES[at - 1]?.film;
    only(now, next);
    if (!next) return;
    let off = false;
    const soon = setTimeout(() => {
      const fetches = (): void => void (off || brings(next).catch(() => undefined));
      if (now) brings(now).then(fetches, fetches);
      else fetches();
    }, 60);
    return () => {
      off = true;
      clearTimeout(soon);
    };
  }, [at]);

  // Their own desk stands in the window where no film does, and from the first thing they say themselves.
  const living = useRef<ReturnType<typeof stands> | null>(null),
    [theirs, standsThere] = useState(false),
    stoodAt = useRef(0);
  /** What they type for the search line, until it stands. */
  const held = useRef<Held | null>(null),
    /** Counts what asked for the line, so that only the last one gets it. */ asked = useRef(0);
  /** They want something else now: no line comes, and nothing they typed comes later. */
  const lets = useCallback(() => {
    asked.current += 1;
    held.current?.off();
    held.current = null;
  }, []);
  /** All they typed, once: the line writes it from here on. */
  const hands = useCallback((): Typed => {
    const all = held.current?.read() ?? types('');
    held.current?.off();
    held.current = null;
    return all;
  }, []);
  useEffect(() => lets, [lets]);
  const lives = useCallback(async (still: () => boolean): Promise<HTMLElement | null> => {
    let desk = await deskComes(held.current ? TYPES_MS : undefined);
    // Its files are still on their way. What they typed waits for them.
    while (!desk && held.current && still()) desk = await deskComes(TYPES_MS);
    const slot = films.current;
    if (!still()) return null;
    if (!desk || !slot || around.read() !== 'open' || slot.closest('[inert],[data-shut]')) return null;
    living.current ??= stands(
      desk,
      () => placeOf(slot),
      () => ROUND * large(),
    );
    // That one is theirs and no example.
    root.current!.dataset['theirs'] = '';
    stoodAt.current = performance.now();
    standsThere(true);
    return desk;
  }, []);
  /** One of the examples, or the empty line with what they type themselves. */
  const tries = useCallback(
    async (words: string) => {
      if (words) lets();
      const now = at,
        mine = (asked.current += 1),
        still = (): boolean => asked.current === mine && here.current === now;
      const desk = await lives(still);
      await held.current?.whole();
      if (!still()) return;
      if (!desk) return lets();
      const example = told?.tries?.find((one) => one.words === words);
      says(
        example ? fresh(example, prices) : words,
        () => glass.current?.focus({ preventScroll: true }),
        example?.pasted,
        words ? undefined : hands,
      );
    },
    [at, told, lives, prices, lets, hands],
  );
  /** The place that the next page grows from, for whoever goes on from the finished picture. */
  const grown = useRef<Try['at'] | 'at once' | null>(null);
  /** Their own desk makes room for the film again. */
  const filmComes = useCallback(() => {
    living.current?.(true);
    living.current = null;
    delete root.current?.dataset['theirs'];
    standsThere(false);
  }, []);
  /** The film goes on from another step. False: there is none. */
  const steps = (by: 1 | -1): boolean => {
    lets();
    const goesOn = hand.current?.step(by) ?? false;
    if (goesOn) filmComes();
    return goesOn;
  };
  // It goes once another picture stands under it, whole.
  useLayoutEffect(
    () => () => {
      if (living.current) grown.current = 'at once';
      filmComes();
    },
    [seen, small, filmComes],
  );
  const here = useRef(at);
  useLayoutEffect(() => {
    here.current = at;
  }, [at]);
  useEffect(() => {
    if (!opens) return;
    const late = setTimeout(isLong, SAYS_MS, true);
    return () => clearTimeout(late);
  }, [opens]);
  /** The desk takes its place, from wherever they are. */
  const goes = useCallback(async () => {
    if (around.read() !== 'open' || opens) return;
    lets();
    open(true);
    let desk = await deskComes();
    // Whoever has typed for the search is told that it is on its way, and Escape ends the wait.
    while (!desk && held.current) desk = await deskComes(TYPES_MS);
    const from = (films.current?.closest('[inert]') ? null : films.current) ?? glass.current;
    if (!desk || !from) return around.over();
    const there = living.current !== null;
    // What was said of the example goes before their own desk comes.
    if (at && !calm() && root.current) {
      root.current.dataset['ends'] = '';
      await new Promise((ok) => setTimeout(ok, ENDS_MS));
      if (around.read() !== 'open') return;
    }
    // They asked for the search meanwhile. It opens on their desk.
    if (held.current) says('', () => desk.querySelector<HTMLElement>('.topbar .search')?.focus({ preventScroll: true }), false, hands);
    around.leaves();
    living.current?.();
    living.current = null;
    await grows(desk, placeOf(from), ROUND * large(), there);
    // The keyboard goes on where a desk begins.
    const now = document.activeElement,
      lost = !now || now === document.body || !!root.current?.contains(now);
    around.over();
    if (lost) desk.querySelector<HTMLElement>('.topbar .search')?.focus({ preventScroll: true });
  }, [opens, at, lets, hands]);
  const opensFrom = (): Try['at'] | 'at once' | null => {
    const from = grown.current;
    grown.current = null;
    // No page stood there before it.
    return under ? from : 'at once';
  };
  const on = useCallback(() => {
      // A second press on “Continue” is not yet one on “Open my desk”.
      if (at >= PAGES.length) return void (goesTo || under !== null || goes());
      lets();
      const rests = !goesTo && !living.current && hand.current?.rests();
      grown.current = (rests && PAGES[at - 1]?.opens) || null;
      turnTo(at + 1);
    }, [at, goesTo, under, goes, lets]),
    back = useCallback(() => {
      lets();
      grown.current = null;
      turnTo(Math.max(0, at - 1));
    }, [at, lets]);

  // Nothing in that desk hears a press while the window is open, so the desk hears it for all of them, and opens. Not the second one of a double press on an
  // example, which was meant for that.
  const pressed = useEffectEvent(
    () => void (performance.now() - stoodAt.current > 700 && !document.querySelector('dialog[open]') && goes()),
  );
  useEffect(() => {
    const desk = theirs ? deskHere() : null;
    if (!desk) return;
    const hear = (e: MouseEvent): void => void (e.target === desk && pressed());
    desk.addEventListener('click', hear);
    return () => desk.removeEventListener('click', hear);
  }, [theirs]);

  /** The page where the line can be tried, and whether they pressed its keys on another one. */
  const asksThere = useRef(false),
    toLine = (): void => {
      asksThere.current = true;
      grown.current = null;
      turnTo(TRIED);
    };
  useEffect(() => {
    // Not before they are there: asked for while the window was only just drawn, this runs once more for the page they come from.
    if (goesTo || at !== TRIED || !asksThere.current) return;
    asksThere.current = false;
    if (held.current) void tries('');
  }, [at, goesTo, tries]);
  /** From here on every key is the line's. It opens on the page where it can be tried, or on their desk if that is on its way. */
  const searches = (first: Typed): void => {
      held.current = holds(glass.current!, first, lets);
      if (came.current) leads();
    },
    leads = (): void => {
      if (opens) return;
      if (at === TRIED && !goesTo) void tries('');
      else toLine();
    };

  // The small window opens into the large one, and closes into it again.
  const was = useRef(small),
    widens = useRef<Way | null>(null);
  useLayoutEffect(() => {
    if (was.current === small || !glass.current) return;
    was.current = small;
    way.current?.finish();
    const run = (widens.current = opensWide({
      glass: glass.current,
      from: small ? [W, H] : [432, 292],
      hello: hello.current!,
      page: pages.current!,
      screen: films.current!,
      bar: bar.current!,
      soft: blurs.current,
      back: small,
    }));
    // Back at the welcome no page is seen any more, and the first one begins anew.
    if (small) void run.rests.then(() => void (here.current || see({ seen: 0, under: null })));
    return () => run.off();
  }, [small]);
  // They are on the second page before the first one stood.
  useLayoutEffect(() => void (at > 1 && widens.current?.finish()), [at]);
  useEffect(() => {
    const off = [...root.current!.querySelectorAll<HTMLElement>('.ar-button')].map((one) => answers(one, glass.current));
    return () => off.forEach((one) => one());
  }, []);

  // It has the keyboard for as long as it stands there. The window itself, so no button wears a ring before somebody uses a key.
  useLayoutEffect(() => {
    if (!glass.current?.contains(document.activeElement) || document.activeElement?.closest('[inert]'))
      glass.current?.focus({ preventScroll: true });
  }, [at]);
  const came = useRef(false);
  const keys = useEffectEvent((e: KeyboardEvent) => {
    if (held.current) return held.current.hears(e);
    if (around.read() !== 'open' || e.isComposing || document.querySelector('dialog[open]')) return;
    // “Press it anywhere” holds on every page, on the welcome too, and never is it the browser's own.
    if (isSearchKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return searches(types(''));
    }
    if (!came.current) return;
    const tried = !goesTo && !small && told?.tries;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    // Their first letter already belongs to the line.
    if (tried && !opens && writesLetter(e) && /\S/.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return searches(types(e.key));
    }
    const rtl = getComputedStyle(root.current!).direction === 'rtl',
      way = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
    if (e.key === 'Tab') {
      const all = [...root.current!.querySelectorAll<HTMLElement>('button:not([tabindex="-1"])')].filter((one) => !one.closest('[inert]')),
        now = all.indexOf(document.activeElement as HTMLElement),
        to = now < 0 ? 0 : now + (e.shiftKey ? -1 : 1);
      if (now >= 0 && to >= 0 && to < all.length) return;
      e.preventDefault();
      all.at(now < 0 ? 0 : to < 0 ? -1 : 0)?.focus();
      return;
    }
    if (!plain) return;
    if (e.key === 'Escape') void goes();
    else if (way === 1) {
      if (small || goesTo || !steps(1)) on();
    } else if (way === -1) {
      if (!small && (goesTo || !steps(-1))) back();
    } else if (e.key === ' ' && !small && !goesTo && !(document.activeElement instanceof HTMLButtonElement)) hand.current?.turn();
    else if (e.key === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) void (e.repeat || on());
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  // Before the window takes the place of the picture (`comesIn`): between the two no key may go past both.
  useLayoutEffect(() => {
    const hear = (e: KeyboardEvent): void => keys(e);
    addEventListener('keydown', hear, true);
    return () => removeEventListener('keydown', hear, true);
  }, []);
  /** The window is theirs from here on, and what they pressed on the picture before it counts. */
  const begins = useEffectEvent(() => {
    came.current = true;
    root.current!.style.visibility = '';
    const ahead = around.ahead(),
      // The app was sooner than the picture: then it has held what they typed.
      typed = heldIn(ahead) ?? (entry?.searching() ? { at: entry.selection(), pasted: entry.pasted(), words: entry.words() } : null),
      pressed = around.takesOver();
    entry?.cancel();
    if (!held.current) glass.current?.focus({ preventScroll: true });
    if (pressed === 'skip') {
      // The picture before it has said so for a while.
      if (ahead?.dataset['says']) isLong(true);
      void goes();
      if (typed) held.current = holds(glass.current!, typed, lets);
    } else if (typed) searches(typed);
    else if (held.current) leads();
    else if (pressed === 'on') on();
  });
  // Where the picture before the app is still on its way in, the window takes its place once that rests. Opened from their own desk, it comes in the same way.
  const comesIn = useEffectEvent((): (() => void) => {
    const all = root.current!,
      before: Ahead | null = around.ahead();
    let off = false;
    // Made while nothing moves, a little at a time, and laid where it will be seen. Without it the page only becomes brighter.
    const softens = async (): Promise<void> => {
      const src = PAGES[0]?.film.first,
        stays = (): boolean => !off && here.current === 0;
      if (off || calm() || !src) return;
      try {
        const first = new Image();
        first.src = src;
        await first.decode();
        if (!stays()) return;
        // An `<img>` would be unpacked once more where it is drawn from, and the page would stand still for as long.
        const beside = await createImageBitmap(await (await fetch(src)).blob()),
          made = await ahead(beside, 1040, 612, stays);
        beside.close();
        if (!made || !stays()) return;
        blurs.current = made;
        films.current?.append(made.veil);
      } catch {
        // It opens without it.
      }
    };
    const stands = (): void => {
      if (off) return;
      begins();
      void softens();
    };
    const comes = (from?: HTMLImageElement): void => {
      if (off || came.current) return;
      begins();
      try {
        if (!from) throw new Error('No picture');
        // Their own desk stands behind it for as long as the picture comes over it.
        all.style.background = 'none';
        way.current = enters({
          root: all,
          desk: from,
          glass: glass.current!,
          words: hello.current!,
          shade: all.querySelector<HTMLElement>('.ar-shade'),
          dark: true,
        });
        void way.current.rests.then(() => {
          all.style.background = '';
          void softens();
        });
      } catch {
        all.style.background = '';
        all.classList.add('comes');
      }
    };
    if (before) {
      if (before.way) {
        way.current = before.way;
        all.style.visibility = 'hidden';
        if (entry?.searching()) before.way.finish();
        void before.way.rests.then(() => {
          if (!off) carries(before, all);
          stands();
        });
      } else stands();
    } else if (at) begins();
    else if (wideWelcome()) stands();
    else {
      all.style.visibility = 'hidden';
      const from = new Image();
      from.src = desk;
      const late = setTimeout(comes, 2_000);
      // Its sign too, but nobody waits for that alone.
      const sign = hello.current?.querySelector('img')?.decode();
      Promise.all([from.decode(), sign?.catch(() => undefined)]).then(
        () => comes(from),
        () => comes(),
      );
      return () => {
        off = true;
        clearTimeout(late);
        way.current?.off();
      };
    }
    return () => {
      off = true;
      way.current?.off();
    };
  });
  useLayoutEffect(() => comesIn(), []);
  // The browser's own Back leads away from it.
  useEffect(() => {
    const left = (): void => around.over();
    addEventListener('popstate', left);
    return () => removeEventListener('popstate', left);
  }, []);

  const wordsOf = useCallback((page: string) => bar.current?.querySelector<HTMLElement>(`[data-page="${page}"]`) ?? null, []);
  const last = seen === PAGES.length,
    // In the place of the line that stood there, so nothing else moves. Whoever hears the page is told by `.ar-aside`.
    opening =
      opens && long ? (
        <p className="ar-opens" aria-hidden>
          Opening your desk…
        </p>
      ) : null;
  return (
    <div
      ref={root}
      className={is === 'leaves' ? 'ar leaves' : 'ar'}
      style={page === 1 ? undefined : { zoom: 1 / page }}
      role="dialog"
      aria-modal="true"
      aria-label="A short look around"
      inert={is === 'leaves'}
    >
      <div className="ar-behind" />
      <div className="ar-shade" />
      <Feedback />
      <div ref={glass} tabIndex={-1} className={small ? 'ar-window small' : 'ar-window'} style={{ zoom: big }}>
        <i className="pane" />
        <i className="edge" />
        <i className="edge wide" />
        <i className="rim" />
        {/* What the films show belongs to nobody: said in one place, for as long as any of them stands there. */}
        <p className={small ? 'ar-whose' : 'ar-whose on'} aria-hidden={small}>
          Example account
        </p>
        <div className="ar-inside">
          <section ref={hello} className={small ? 'ar-hello on' : 'ar-hello'} inert={!small}>
            <img src="/brand/mark-small.svg" alt="" draggable={false} />
            <h1>Welcome to INTAFACED</h1>
            {opening ?? <p>{MARKETS}</p>}
            <button type="button" className="ar-button" onClick={on}>
              <span>Watch the tour</span>
            </button>
            <button type="button" className="ar-quiet" onClick={() => void goes()}>
              Skip
            </button>
          </section>
          <section ref={pages} className={small ? 'ar-page' : 'ar-page on'} inert={small}>
            <div ref={films} className="ar-films">
              {PAGES.map((one, i) =>
                Math.abs(i + 1 - at) <= 1 || i + 1 === seen || i + 1 === under ? (
                  <Film
                    key={one.id}
                    page={one}
                    reel={one.film}
                    wanted={i + 1 === Math.max(at, 1)}
                    on={i + 1 === seen}
                    under={i + 1 === under}
                    // It begins once it is seen whole, so on a slow computer nobody misses its first seconds, and waits while their own desk stands over it.
                    holds={goesTo || opens || theirs || under !== null}
                    opens={opensFrom}
                    drawn={drawn}
                    covers={covers}
                    hand={hand}
                    words={wordsOf}
                    asks={tries}
                    goesOn={on}
                    waits={offer}
                    rested={rest}
                    own={own}
                  />
                ) : null,
              )}
            </div>
            <div ref={bar} className="ar-bar">
              {PAGES.map((one) => (
                <div
                  key={one.id}
                  data-page={one.id}
                  className={[
                    'ar-words',
                    one === told && 'on',
                    one.steps.length > 3 ? one.steps.some((step) => step.line.length > 40) && 'told' : one.steps.length ? 'few' : 'alone',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  inert={one !== told || goesTo}
                >
                  <div className="says">
                    <h1>{one.headline}</h1>
                    {opening && one === told ? (
                      opening
                    ) : theirs && one === told ? (
                      <>
                        <p>Your active desk.</p>
                        <div className="ar-own">
                          <button
                            type="button"
                            className="ar-quiet"
                            onClick={() => {
                              hand.current?.ends();
                              filmComes();
                              glass.current?.focus({ preventScroll: true });
                            }}
                          >
                            Try another
                          </button>
                          <button type="button" className="ar-quiet" onClick={() => void goes()}>
                            Open it now
                          </button>
                        </div>
                      </>
                    ) : (
                      <p>{(rested === one.id && ((own && one.afterOwn) || one.after)) || one.line}</p>
                    )}
                  </div>
                  <div className="ar-steps" hidden={!one.steps.length}>
                    {one.steps.map((step) => (
                      <button
                        key={step.title}
                        type="button"
                        onClick={() => {
                          lets();
                          hand.current?.from(step.from);
                          filmComes();
                        }}
                      >
                        <u />
                        <b>{step.title}</b>
                        <Plays />
                        <span>{step.line}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="ar-hands">
                <div className="row">
                  <button type="button" className="ar-quiet" onClick={back}>
                    Back
                  </button>
                  <button type="button" className="ar-button" onClick={on}>
                    <span key={String(last)}>{last ? 'Open my desk' : 'Continue'}</span>
                  </button>
                </div>
                <div className="foot">
                  <button type="button" className="ar-quiet" onClick={() => void goes()}>
                    Skip
                  </button>
                  <div className="ar-dots" role="img" aria-label={`Page ${(seen || at) + 1} of ${PAGES.length + 1}`}>
                    <u />
                    {PAGES.map((one) => (
                      <u key={one.id} className={one === told ? 'on' : undefined} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
        <button
          type="button"
          className="ar-again"
          hidden={waiting !== told?.id}
          tabIndex={waiting === told?.id ? 0 : -1}
          onClick={() => hand.current?.turn()}
        >
          <Plays />
          Play
        </button>
      </div>
      <p className="ar-aside" role="status">
        {opens && is === 'open' ? 'Opening your desk…' : ''}
      </p>
    </div>
  );
}
