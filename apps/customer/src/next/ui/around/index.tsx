/**
 * The way around, for whoever is new here: a small welcome over their desk grows into a window, a few short films in it show what the app does, and the
 * window becomes the desk. They read and watch; nothing is asked of them. The films play by themselves, and everything beside them is real: the words, the
 * steps, how far they are and the buttons follow the film's own clock. Continue, Back, Skip, each step, the arrow keys, Space and Escape work at any moment,
 * also while a film is still coming or never comes.
 */
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { around } from '../../base/around.ts';
import { pageSize } from '../../base/size.ts';
import { away } from '../../base/windows.ts';
import behind from './behind.webp?url';
import { calm, deskComes, EASE, grows } from './grow.ts';
import { comes, film, forget } from './film.ts';
import { PAGES, type Page } from './pages.ts';
import mark from '../desk/mark.svg';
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
const large = (): number => {
  const most = devicePixelRatio < 1.5 ? MOST.plain : MOST.sharp;
  return Math.min(most, (innerWidth - 32) / W, Math.max((innerHeight * TALL) / H, Math.min(1, (innerHeight - 28) / H)));
};
const watchSize = (tell: () => void): (() => void) => {
  addEventListener('resize', tell);
  const off = pageSize.watch(tell);
  return () => {
    removeEventListener('resize', tell);
    off();
  };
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
}
/** One page's film. `still`: its finished picture stands in for it, because none has come, or none is wanted here. */
function Film({
  page,
  on,
  hand,
  words,
}: {
  page: Page;
  on: boolean;
  hand: { current: Hand | null };
  words: () => HTMLElement | null;
}): JSX.Element {
  const video = useRef<HTMLVideoElement>(null),
    [stands, is] = useState<Stands>(comes() ? 'waits' : 'still'),
    [shown, show] = useState(false),
    wanted = useRef<number | null>(comes() ? 0 : null),
    paused = useRef(false);
  const tell = useCallback((t: number | null) => tells(words(), page, t), [page, words]);

  const plays = useEffectEvent(async (at: number) => {
    const v = video.current;
    if (!v) return;
    wanted.current = at;
    paused.current = false;
    try {
      const src = await film(page.film);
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
  const stops = useEffectEvent(() => {
    paused.current = true;
    video.current?.pause();
    is('rests');
  });

  // Its turn: it plays from the start. When it isn't any more it rests, and is ready to be seen from the start again.
  useEffect(() => {
    const v = video.current;
    if (!on) {
      if (!v?.src) return;
      const soon = setTimeout(() => {
        v.pause();
        v.currentTime = 0;
      }, 300);
      return () => clearTimeout(soon);
    }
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
    return () => clearTimeout(late);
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
          to = by > 0 ? now + 1 : t - page.steps[now]!.from > 1.2 ? now : now - 1,
          step = page.steps[to];
        if (!step || stands === 'still' || (by > 0 && v?.ended)) return false;
        void plays(step.from);
        return true;
      },
      turn() {
        const v = video.current;
        if (stands === 'runs' && v && !v.ended) stops();
        else void plays(v?.src && !v.ended && paused.current ? v.currentTime : 0);
      },
    };
  }, [on, hand, page, stands]);

  const offers = stands === 'rests' || stands === 'still';
  return (
    <div className={on ? 'ar-film on' : 'ar-film'} inert={!on}>
      <img className="shown" src={page.film.first} alt="" draggable={false} />
      <img className={stands === 'still' ? 'shown' : ''} src={page.film.last} alt="" draggable={false} />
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
          if (!video.current?.src) return;
          is('still');
          tell(null);
        }}
      />
      <button type="button" className="ar-again" hidden={!offers} tabIndex={offers ? 0 : -1} onClick={() => hand.current?.turn()}>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          {stands === 'rests' && !paused.current ? (
            <path d="M2.2 4.2A4.3 4.3 0 1 1 1.7 6.600M2 1.700v2.700h2.700" />
          ) : (
            <path d="M3.500 2v8l6-4z" fill="currentColor" />
          )}
        </svg>
        {stands === 'rests' && !paused.current ? 'Replay' : 'Play'}
      </button>
    </div>
  );
}

export default function Around(): JSX.Element {
  const is = useSyncExternalStore(around.watch, around.read),
    big = useSyncExternalStore(watchSize, large),
    page = useSyncExternalStore(watchSize, pageIs),
    [at, turnTo] = useState(() => Math.min(around.begins(), PAGES.length)),
    [opens, open] = useState(false),
    root = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLDivElement>(null),
    films = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null),
    onwards = useRef<HTMLButtonElement>(null),
    hand = useRef<Hand | null>(null),
    small = at === 0;

  useEffect(() => around.at(at), [at]);
  useEffect(() => forget, []);
  // The film of the page that comes next is fetched while this one plays, and that of the first page during the welcome.
  useEffect(() => {
    if (!comes()) return;
    const next = PAGES[at];
    if (!next) return;
    const soon = setTimeout(() => {
      const fetches = (): void => void film(next.film).catch(() => undefined);
      if (at === 0) return fetches();
      film(PAGES[at - 1]!.film).then(fetches, fetches);
    }, 60);
    return () => clearTimeout(soon);
  }, [at]);

  /** The desk takes its place, from wherever they are. */
  const goes = useCallback(async () => {
    if (around.read() !== 'open' || opens) return;
    open(true);
    const desk = await deskComes(),
      from = (films.current?.closest('[inert]') ? null : films.current) ?? glass.current;
    if (!desk || !from) return around.over();
    const { x, y, width, height } = from.getBoundingClientRect();
    around.leaves();
    await grows(desk, { x, y, w: width, h: height }, ROUND * large());
    around.over();
    // The keyboard goes on where a desk begins.
    if (!document.activeElement || document.activeElement === document.body)
      desk.querySelector<HTMLElement>('.topbar .search')?.focus({ preventScroll: true });
  }, [opens]);
  const on = useCallback(() => (at < PAGES.length ? turnTo(at + 1) : void goes()), [at, goes]),
    back = useCallback(() => turnTo(Math.max(0, at - 1)), [at]);

  // The small window opens into the large one, and closes into it again.
  const was = useRef(small);
  useLayoutEffect(() => {
    if (was.current === small || !glass.current) return;
    was.current = small;
    if (calm()) return;
    const [a, b] = small ? [[W, H] as const, [432, 292] as const] : [[432, 292] as const, [W, H] as const];
    const run = glass.current.animate(
      { width: [`${a[0]}px`, `${b[0]}px`], height: [`${a[1]}px`, `${b[1]}px`] },
      { duration: 640, easing: EASE },
    );
    return () => run.cancel();
  }, [small]);

  // It has the keyboard for as long as it stands there.
  useLayoutEffect(() => {
    onwards.current?.focus({ preventScroll: true });
  }, [small]);
  const keys = useEffectEvent((e: KeyboardEvent) => {
    if (around.read() !== 'open' || e.isComposing || document.querySelector('dialog[open]')) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey,
      rtl = getComputedStyle(root.current!).direction === 'rtl',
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
    } else if (
      e.key === ' ' &&
      !small &&
      !(document.activeElement instanceof HTMLButtonElement && document.activeElement !== onwards.current)
    )
      hand.current?.turn();
    else if (e.key === 'Enter' && !root.current?.contains(document.activeElement)) on();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  useEffect(() => {
    const hear = (e: KeyboardEvent): void => keys(e);
    addEventListener('keydown', hear, true);
    return () => removeEventListener('keydown', hear, true);
  }, []);
  // The browser's own Back leads away from it.
  useEffect(() => {
    const left = (): void => around.over();
    addEventListener('popstate', left);
    return () => removeEventListener('popstate', left);
  }, []);

  const wordsOf = useCallback(() => bar.current?.querySelector<HTMLElement>('.ar-words.on') ?? null, []);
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
      <div className="ar-behind" style={{ backgroundImage: `url(${behind})` }} />
      <div className="ar-shade" />
      <div ref={glass} className={small ? 'ar-window small' : 'ar-window'} style={{ zoom: big }}>
        <i className="pane" />
        <i className="edge" />
        <i className="edge wide" />
        <i className="rim" />
        <div className="ar-inside">
          <section className={small ? 'ar-hello on' : 'ar-hello'} inert={!small}>
            <img src={mark} alt="" draggable={false} />
            <h1>Welcome to INTAFACED</h1>
            <p>One trading desk for crypto, US stocks, gold and oil.</p>
            <button ref={small ? onwards : undefined} type="button" className="ar-button" onClick={on}>
              Get started
            </button>
            <button type="button" className="ar-quiet" onClick={() => void goes()}>
              Skip
            </button>
          </section>
          <section className={small ? 'ar-page' : 'ar-page on'} inert={small}>
            <div ref={films} className="ar-films">
              {PAGES.map((one, i) =>
                Math.abs(i + 1 - at) <= 1 ? <Film key={one.id} page={one} on={i + 1 === at} hand={hand} words={wordsOf} /> : null,
              )}
            </div>
            <div ref={bar} className="ar-bar">
              {PAGES.map((one, i) => (
                <div key={one.id} className={i + 1 === at ? 'ar-words on' : 'ar-words'} inert={i + 1 !== at}>
                  <div className="says">
                    <h1>{one.headline}</h1>
                    <p>{one.line}</p>
                  </div>
                  <div className="ar-steps">
                    {one.steps.map((step) => (
                      <button key={step.title} type="button" onClick={() => hand.current?.from(step.from)}>
                        <u />
                        <b>{step.title}</b>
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
                  <button ref={small ? undefined : onwards} type="button" className="ar-button" onClick={on}>
                    {last ? 'Open your desk' : 'Continue'}
                  </button>
                </div>
                <div className="foot">
                  <button type="button" className="ar-quiet" onClick={() => void goes()}>
                    Skip
                  </button>
                  <div className="ar-dots" role="img" aria-label={`Page ${Math.max(1, at)} of ${PAGES.length}`}>
                    {PAGES.map((one, i) => (
                      <u key={one.id} className={i + 1 === at ? 'on' : undefined} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
      <p className="ar-aside" role="status">
        {opens && is === 'open' ? 'Opening your desk…' : ''}
      </p>
    </div>
  );
}
