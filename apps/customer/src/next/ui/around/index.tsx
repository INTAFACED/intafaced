/**
 * The way around, for whoever is new here: a small welcome over their desk grows into a window, a few short films in it show what the app does, and the
 * window becomes the desk. They read and watch; nothing is asked of them. The films play by themselves, and everything beside them is real: the words, the
 * steps, how far they are and the buttons follow the film's own clock. Continue, Back, Skip, each step, the arrow keys, Space and Escape work at any moment,
 * also while a film is still coming or never comes.
 */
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
import { isSearchKey } from '../../base/desk-entry.ts';
import { pageSize } from '../../base/size.ts';
import { away } from '../../base/windows.ts';
import { calm, deskComes, grows, stands } from './grow.ts';
import { fresh, type Prices } from './fresh.ts';
import { says } from './says.ts';
import { comes, fails, film, forget, only, plays as canPlay } from './film.ts';
import { ahead, answers, carries, enters, grows as opensWide, type Ahead as Soft, type Way } from './entrance.ts';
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
/** So long nobody is kept waiting for a film: then its finished picture stands there, with all of its words. */
const PATIENCE_MS = 3_500;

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
const pageIs = (): number => Number(document.documentElement.style.zoom) || 1;

/** What the film's clock says to the steps under it. `t` null: no film runs, so all of them are there to read. */
function tells(root: HTMLElement | null, page: Page, t: number | null): void {
  const all = root?.querySelectorAll<HTMLElement>('.ar-steps > button');
  all?.forEach((one, i) => {
    const { from, to } = page.steps[i]!,
      [line, title, words] = [one.querySelector('u')!, one.querySelector('b')!, one.querySelector('span')!],
      last = i === all.length - 1,
      on = t === null ? 1 : soft(span(t, i ? from - 0.12 : -1, i ? from + 0.2 : 0)) * (last ? 1 : 1 - soft(span(t, to - 0.12, to + 0.2)));
    line.style.transform = `scaleX(${t === null ? 0 : span(t, from, to)})`;
    line.style.opacity = t !== null && t >= to && !last ? '0.45' : '1';
    title.style.opacity = String(0.55 + 0.45 * on);
    words.style.opacity = String(on);
    words.style.transform = `translateY(${(1 - on) * 3}px)`;
    const now = t !== null && t >= from && (t < to || last);
    if (now !== (one.ariaCurrent === 'step')) one.ariaCurrent = now ? 'step' : null;
  });
}

type Stands = 'waits' | 'runs' | 'rests' | 'still';
interface Hand {
  /** Plays from here on. */ from(at: number): void;
  /** The next step, or the one before. False: there is none. */ step(by: 1 | -1): boolean;
  /** Stops and goes on. */ turn(): void;
  /** Its finished picture stands there. */ rests(): boolean;
}
/** One page's film. `still`: its finished picture stands in for it, because none has come, or none is wanted here. */
function Film({
  page,
  reel,
  on,
  over,
  opens,
  drawn,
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
  on: boolean;
  /** Its pictures lie over the others. */ over: boolean;
  /** Where in the page before it began, or null for a quiet change. Asked once, when its pictures come. */ opens: () => Try['at'] | null;
  drawn: () => void;
  hand: { current: Hand | null };
  /** Its own words under it. */ words: (page: string) => HTMLElement | null;
  /** Which page has a film that could play and doesn't. */ waits: Dispatch<SetStateAction<string | null>>;
  /** Its finished picture stands there, or no longer. */ rested: (page: string | null) => void;
  /** They press an answer in its finished picture. */ asks: (words: string) => void;
  /** They press the answer that the next page gives. */ goesOn: () => void;
  own: boolean;
}): JSX.Element {
  const video = useRef<HTMLVideoElement>(null),
    [stands, is] = useState<Stands>(comes() ? 'waits' : 'still'),
    [shown, show] = useState(false),
    wanted = useRef<number | null>(comes() ? 0 : null),
    paused = useRef(false);
  const tell = useCallback((t: number | null) => tells(words(page.id), page, t), [page, words]);
  // The page before it stands until this one's first picture can be drawn, so nothing flashes between two of them.
  const pictures = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    let off = false;
    const all = [...pictures.current!.querySelectorAll('img')].slice(...(comes() ? [0, 1] : [1, 2])),
      there = (): void => void (off || drawn());
    Promise.race([Promise.all(all.map((one) => one.decode())), new Promise((late) => setTimeout(late, 1_200))]).then(there, there);
    return () => {
      off = true;
    };
  }, [on, drawn]);

  // It goes on from a place in the page before it: that place becomes the whole picture.
  const from = useEffectEvent(opens);
  useLayoutEffect(() => {
    const at = over ? from() : null;
    if (!at) return;
    const [x, y, w] = at,
      run = pictures.current!.animate(
        [
          {
            transform: `translate(${x}px, ${y}px) scale(${w / 1040})`,
            opacity: 0,
            borderRadius: '24px',
            boxShadow: '0 0 0 2px rgba(200, 232, 214, 0.5), 0 40px 120px rgba(0, 0, 0, 0.7)',
          },
          { opacity: 1, offset: 0.24 },
          { transform: 'none', opacity: 1, borderRadius: '12px', boxShadow: '0 0 0 0 rgba(200, 232, 214, 0), 0 0 0 rgba(0, 0, 0, 0)' },
        ],
        { duration: 600, easing: 'cubic-bezier(0.32, 0.72, 0.18, 1)' },
      );
    return () => run.cancel();
  }, [over]);

  const plays = useEffectEvent(async (at: number) => {
    const v = video.current;
    if (!v) return;
    wanted.current = at;
    paused.current = false;
    try {
      const src = await brings(reel);
      if (video.current !== v || wanted.current !== at) return;
      if (!v.src) v.src = src;
      if (Math.abs(v.currentTime - at) > 0.02) v.currentTime = at;
      if (!on || away()) return;
      await v.play();
      if (video.current !== v) return;
      wanted.current = null;
      show(true);
      is('runs');
    } catch {
      // It didn't come, or this browser plays nothing by itself just now.
      if (video.current !== v || wanted.current !== at) return;
      wanted.current = null;
      show(false);
      is('still');
      tell(null);
    }
  });
  const done = on && (stands === 'still' || (stands === 'rests' && !paused.current));
  useEffect(() => {
    if (done) rested(page.id);
    return () => rested(null);
  }, [done, page, rested]);
  const stops = useEffectEvent(() => {
    paused.current = true;
    video.current?.pause();
    is('rests');
  });

  // When it isn't its turn any more and another page has covered it, it rests, and is ready to be seen from the start again. Not a moment sooner.
  useEffect(() => {
    if (on || over) return;
    const soon = setTimeout(() => {
      const v = video.current;
      if (!v?.src) return;
      v.pause();
      v.currentTime = 0;
    }, 1_000);
    return () => clearTimeout(soon);
  }, [on, over]);
  // Its turn: it plays from the start.
  useEffect(() => {
    if (!on) return;
    if (!comes()) {
      show(false);
      is('still');
      tell(null);
      return;
    }
    tell(0);
    is('waits');
    void plays(0);
    const late = setTimeout(() => {
      if (wanted.current === null || video.current?.src) return;
      wanted.current = null;
      is('still');
      tell(null);
    }, PATIENCE_MS);
    return () => {
      clearTimeout(late);
      // They went on: it isn't waited for any more.
      wanted.current = null;
    };
  }, [on, tell]);

  // Nobody looks: it waits for them.
  useEffect(() => {
    if (!on) return;
    const look = (): void => {
      const v = video.current;
      if (!v) return;
      if (away()) v.pause();
      else if (wanted.current !== null) void plays(wanted.current);
      else if (v.src && !paused.current && !v.ended && stands === 'runs') void v.play().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [on, stands]);

  // The words go by the film's own clock, picture by picture.
  useEffect(() => {
    if (!on || stands !== 'runs') return;
    let next = 0;
    const draw = (): void => {
      if (video.current) tell(video.current.currentTime);
      next = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(next);
  }, [on, stands, tell]);

  useLayoutEffect(() => {
    if (!on) return;
    hand.current = {
      from: (at) => void plays(at),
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
        else void plays(v?.src && !v.ended && paused.current ? v.currentTime : 0);
      },
    };
  }, [on, hand, page, stands]);

  // A film that waits is offered, except where none of ours ever plays. One that was seen to its end is played again by its steps.
  const offers = on && (stands === 'still' || (stands === 'rests' && paused.current)) && canPlay(reel);
  useEffect(() => {
    waits((was) => (offers ? page.id : was === page.id ? null : was));
  }, [offers, page, waits]);
  return (
    <div ref={pictures} className={over ? 'ar-film on' : 'ar-film'} inert={!on}>
      {/* Drawn in the same moment as the page around it, never a moment after. */}
      <img className="shown" src={reel.first} alt="" draggable={false} decoding="sync" />
      <img className={stands === 'still' ? 'shown' : ''} src={reel.last} alt="" draggable={false} decoding="sync" />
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
          const at = v.currentTime;
          v.removeAttribute('src');
          if (on && fails(reel)) return void plays(at);
          is('still');
          tell(null);
        }}
      />
      {on && ((stands === 'rests' && !paused.current) || stands === 'still')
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
/** `own`: somebody is signed in, so what asks about their own trades has an answer. `prices`: what the examples to press are worked out from. */
export default function Around({ own = false, prices }: { own?: boolean; prices?: Prices }): JSX.Element {
  const is = useSyncExternalStore(around.watch, around.read),
    big = useSyncExternalStore(watchSize, large),
    page = useSyncExternalStore(watchSize, pageIs),
    [at, turnTo] = useState(() => Math.min(around.begins(), PAGES.length)),
    [opens, open] = useState(false),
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
    /** The page whose pictures are seen: the one they are on, as soon as it has any. */
    [seen, see] = useState(at),
    drawn = useCallback(() => see(at), [at]);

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
    told = PAGES[at - 1];
  const lives = useCallback(async (): Promise<HTMLElement | null> => {
    const desk = await deskComes(),
      slot = films.current;
    if (!desk || !slot || around.read() !== 'open' || slot.closest('[inert]')) return null;
    living.current ??= stands(
      desk,
      () => placeOf(slot),
      () => ROUND * large(),
    );
    // That one is theirs and no example.
    root.current!.dataset['theirs'] = '';
    return desk;
  }, []);
  const tries = useCallback(
    async (words: string) => {
      const now = at;
      if ((await lives()) && here.current === now) {
        const example = told?.tries?.find((one) => one.words === words);
        says(example ? fresh(example, prices) : words, () => glass.current?.focus({ preventScroll: true }), example?.pasted);
      }
    },
    [at, told, lives, prices],
  );
  const here = useRef(at);
  useLayoutEffect(() => {
    here.current = at;
  }, [at]);
  // It goes once another picture stands under it.
  useLayoutEffect(
    () => () => {
      living.current?.(true);
      living.current = null;
      delete root.current?.dataset['theirs'];
    },
    [seen, small],
  );
  /** The desk takes its place, from wherever they are. */
  const goes = useCallback(async () => {
    if (around.read() !== 'open' || opens) return;
    open(true);
    const desk = await deskComes(),
      from = (films.current?.closest('[inert]') ? null : films.current) ?? glass.current;
    if (!desk || !from) return around.over();
    const there = living.current !== null;
    around.leaves();
    living.current?.();
    living.current = null;
    await grows(desk, placeOf(from), ROUND * large(), there);
    // The keyboard goes on where a desk begins.
    const now = document.activeElement,
      lost = !now || now === document.body || !!root.current?.contains(now);
    around.over();
    if (lost) desk.querySelector<HTMLElement>('.topbar .search')?.focus({ preventScroll: true });
  }, [opens]);
  /** The place that the next page grows from, for whoever goes on from the finished picture. */
  const grown = useRef<Try['at'] | null>(null),
    opensFrom = useCallback(() => {
      const from = grown.current;
      grown.current = null;
      return from;
    }, []);
  const on = useCallback(() => {
      if (at >= PAGES.length) return void goes();
      const rests = !calm() && !living.current && hand.current?.rests();
      grown.current = (rests && PAGES[at - 1]?.opens) || null;
      turnTo(at + 1);
    }, [at, goes]),
    back = useCallback(() => {
      grown.current = null;
      turnTo(Math.max(0, at - 1));
    }, [at]);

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
    if (!came.current || around.read() !== 'open' || e.isComposing || document.querySelector('dialog[open]')) return;
    if (told?.tries && isSearchKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return void tries('');
    }
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    // Their first letter already belongs to the line.
    if (told?.tries && plain && e.key.length === 1 && /\S/.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return void tries(e.key);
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
      if (small || !hand.current?.step(1)) on();
    } else if (way === -1) {
      if (!small && !hand.current?.step(-1)) back();
    } else if (e.key === ' ' && !small && !(document.activeElement instanceof HTMLButtonElement)) hand.current?.turn();
    else if (e.key === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) on();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  useEffect(() => {
    const hear = (e: KeyboardEvent): void => keys(e);
    addEventListener('keydown', hear, true);
    return () => removeEventListener('keydown', hear, true);
  }, []);
  /** The window is theirs from here on, and what they pressed on the picture before it counts. */
  const begins = useEffectEvent(() => {
    came.current = true;
    root.current!.style.visibility = '';
    const pressed = around.takesOver();
    glass.current?.focus({ preventScroll: true });
    if (pressed === 'on') on();
    else if (pressed === 'skip') void goes();
  });
  // Where the picture before the app is still on its way in, the window takes its place once that rests. Opened from their own desk, it comes in the same way.
  const comesIn = useEffectEvent((): (() => void) => {
    const all = root.current!,
      before: Ahead | null = around.ahead();
    let off = false;
    const softens = (): void => {
      const src = PAGES[0]?.film.first;
      if (off || calm() || !src) return;
      const first = new Image();
      first.src = src;
      first.decode().then(
        () => {
          // Made while nothing moves. Without it the page only becomes brighter.
          if (off || !small) return;
          try {
            blurs.current = ahead(first, 1040, 612);
          } catch {
            blurs.current = null;
          }
        },
        () => undefined,
      );
    };
    const stands = (): void => {
      if (off) return;
      begins();
      softens();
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
          softens();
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
        void before.way.rests.then(() => {
          if (!off) carries(before, all);
          stands();
        });
      } else stands();
    } else if (at) begins();
    else {
      all.style.visibility = 'hidden';
      const from = new Image();
      from.src = desk;
      const late = setTimeout(comes, 2_000);
      from.decode().then(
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
  const last = at === PAGES.length;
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
            <p>One trading desk for crypto, US stocks, gold and oil.</p>
            <button type="button" className="ar-button" onClick={on}>
              <span>Get started</span>
            </button>
            <button type="button" className="ar-quiet" onClick={() => void goes()}>
              Skip
            </button>
          </section>
          <section ref={pages} className={small ? 'ar-page' : 'ar-page on'} inert={small}>
            <div ref={films} className="ar-films">
              {PAGES.map((one, i) =>
                Math.abs(i + 1 - at) <= 1 || i + 1 === seen ? (
                  <Film
                    key={one.id}
                    page={one}
                    reel={one.film}
                    on={i + 1 === at}
                    over={i + 1 === seen}
                    opens={opensFrom}
                    drawn={drawn}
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
              {PAGES.map((one, i) => (
                <div
                  key={one.id}
                  data-page={one.id}
                  className={[
                    'ar-words',
                    i + 1 === at && 'on',
                    one.steps.length > 3 ? one.steps.some((step) => step.line.length > 40) && 'told' : one.steps.length ? 'few' : 'alone',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  inert={i + 1 !== at}
                >
                  <div className="says">
                    <h1>{one.headline}</h1>
                    <p>{(rested === one.id && one.after) || one.line}</p>
                  </div>
                  <div className="ar-steps" hidden={!one.steps.length}>
                    {one.steps.map((step) => (
                      <button key={step.title} type="button" onClick={() => hand.current?.from(step.from)}>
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
                    <span>{last ? 'Open my desk' : 'Continue'}</span>
                  </button>
                </div>
                <div className="foot">
                  <button type="button" className="ar-quiet" onClick={() => void goes()}>
                    Skip
                  </button>
                  <div className="ar-dots" role="img" aria-label={`Page ${at + 1} of ${PAGES.length + 1}`}>
                    <u />
                    {PAGES.map((one, i) => (
                      <u key={one.id} className={i + 1 === at ? 'on' : undefined} />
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
