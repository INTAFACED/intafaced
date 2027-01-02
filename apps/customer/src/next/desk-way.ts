/**
 * The way from Home into the desk and back, tied to this page. What it draws is in `enter/load.ts`; here is only when the two change places and
 * where the desk stands. The app draws one of them at a time, so the desk is built under the closed canvas, and then loads where it stands. On the way
 * back the desk that was left stands over Home until it is folded away (`enter/stays.ts`).
 */
import { deskHere } from './base/fold-desk';
import { pageZoom } from './base/page-zoom';
import { dropSize, keepSize, RESTING, seen } from './base/rest';
import { way } from './base/way';
import { BACK, LOADS, LOADS_FIRST, measure, waiting, type Place, type Stage, type Take } from './enter/load';
import { outermost, willStay, type Stays } from './enter/stays';

/** How long each way takes. The first time it can be watched: ~760 ms in, ~420 ms back. After that both are crisp, ~85 ms, and back is never the slower one. */
const MOST = { in: { first: 840, again: 90 }, out: { first: 420, again: 85 } },
  LEAST = { in: { first: 600, again: 70 }, out: { first: 400, again: 45 } };
/** The canvas never stays closed longer than this for a desk that has nothing to draw: then it opens on what the desk says. */
const PATIENCE = 600;
/** How long the desk stays for what `go` is told to wait for. */
const HOLDS = 2_000;

export interface Way {
  /**
   * `there`: what has to stand below the desk before it goes, such as the result of a decision. Such a moment is seen once, so it is as long as the first
   * time. For whoever asked for less movement the desk stands still until then, and is gone at once.
   * False: nothing moves (`to` is null, or less movement is asked for and nothing has to be waited for), and `change` was not called. What still moved has
   * ended.
   */
  go(to: 'in' | 'out' | null, change: () => void, there?: string): boolean;
  close(): void;
}
interface Run {
  take: Take;
  stage: Stage;
  /** Changes the page, once, in the very picture in which the canvas covers all of it. */
  change: (() => void) | null;
  at: number;
  pace: number;
  /** When all of it is over, counted from the press: a desk that takes a while to stand doesn't start the time again. */
  until: number;
  least: number;
  last: number;
  /** Since when it waits for the desk to stand. */
  waits: number;
  /** Distinct animation frames painted after the target screen stood (`< 2` holds pointer events to block blind double-clicks before first paint). */
  shown: number;
  /** Viewport size at the start of the run so only real viewport resizes end the animation. */
  size: { w: number; h: number };
  /** Only on the way back: the desk that is left. */
  desk: Stays | null;
  /** The desk stands still until this is there, and no longer than `HOLDS`. */
  holds: { there: string; since: number } | null;
  /** Less movement is asked for: nothing is drawn. */
  calm: boolean;
}

/** The second half of a double press belongs to the first: it never leads straight back. Counted from when the hand came down, however late the page hears of it. */
const ONE_PRESS = 350;
const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'] as const;
const door = (): Place => {
  const r = document.querySelector('.glass .door')?.getBoundingClientRect();
  return r?.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : { x: 14, y: innerHeight - 80, w: 58, h: 66 };
};
/** It stands as soon as its boxes are in the DOM — never blocked on network market fetches or every secondary chart canvas. */
const stands = (): boolean => document.querySelector('.summit .box:not([hidden]) .panel') !== null;

/**
 * Home is drawn at a size of its own, and the page takes it while the desk still stands. A desk that gets its own size back only after that is styled and
 * laid out twice inside the press, once at a size nobody sees. So it keeps its size from before that moment on (`base/rest.ts`). `letGo` takes that away
 * again from a desk that doesn't stay.
 */
function deskAsItIs(): { letGo(): void } {
  const desk = [...document.querySelectorAll<HTMLElement>('.summit')].find(seen);
  if (desk) keepSize(desk);
  return { letGo: () => void (desk && !desk.matches(RESTING) && dropSize(desk)) };
}

export function openWay(hand = { x: -1, y: -1 }): Way {
  let run: Run | null = null,
    raf = 0,
    switching = false,
    leaves: ReturnType<typeof deskAsItIs> | null = null,
    pressed = { at: -ONE_PRESS, x: -1, y: -1 };
  const been = { in: false, out: false };
  const canvas = document.createElement('canvas'),
    over = document.createElement('div');
  over.hidden = true;
  over.style.cssText = 'position:fixed;inset:0;z-index:100;contain:strict';
  canvas.style.display = 'block';
  over.append(canvas);
  document.body.append(over);
  const pen = canvas.getContext('2d');

  /** One dot of the canvas is one dot of the screen, whatever size the page is drawn at. */
  const fit = (): void => {
    over.style.zoom = String(1 / pageZoom());
    const [w, h] = [innerWidth, innerHeight].map((side) => Math.ceil(side * devicePixelRatio - 0.01)) as [number, number];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.style.width = `${w / devicePixelRatio}px`;
    canvas.style.height = `${h / devicePixelRatio}px`;
  };
  const bare = (at: Place): Stage => {
    const k = devicePixelRatio;
    const spot = { x: Math.round(at.x * k), y: Math.round(at.y * k), w: Math.round(at.w * k), h: Math.round(at.h * k) };
    return { w: canvas.width, h: canvas.height, k, door: spot, parts: [] };
  };
  const end = (): void => {
    const was = run;
    run = null;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    if (was?.change) was.change();
    was?.desk?.end();
    over.hidden = true;
    if (was) way.runs = false;
  };
  const paint = (one: Run, now: number): void => {
    if (one.calm) return;
    if (one.take.stands) one.desk?.leave(one.take.stands(one.at, one.stage), one.stage.k);
    if (!one.waits) return one.take.paint(pen!, one.at, one.stage);
    waiting(pen!, now - one.waits, one.stage);
  };
  const syncPointer = (one: Run): void => {
    // Only let clicks pass through after 2 distinct painted frames of the switched screen so a queued double-click never hits unseen controls.
    over.style.pointerEvents =
      one.change || one.waits || one.shown < 2 || !one.take.shows(one.at, one.stage, hand.x, hand.y) ? 'auto' : 'none';
  };
  /** Home stands behind the desk already: what comes in when it is first opened doesn't come in once more. */
  const homeRests = (): void => {
    for (const one of document.querySelector('.glass')?.getAnimations?.({ subtree: true }) ?? [])
      // One that never ends goes on, and so does one that follows a list as it is scrolled.
      if (one instanceof CSSAnimation && one.timeline === document.timeline && one.effect?.getComputedTiming().endTime !== Infinity)
        one.finish();
  };
  const step = (now: number): void => {
    raf = 0;
    const one = run;
    if (!one) return;
    if (one.holds) {
      if (document.querySelector(one.holds.there) || now - one.holds.since > HOLDS) {
        one.holds = null;
        one.until = now + one.least;
        homeRests();
        if (one.calm) return end();
      }
    } else if (one.waits) {
      const late = now - one.waits > PATIENCE;
      if (stands() || late) {
        const { x, y, w, h } = one.stage.door,
          k = one.stage.k;
        const stage = measure(document, 1, k, canvas.width, canvas.height, { x: x / k, y: y / k, w: w / k, h: h / k });
        if (stage) Object.assign(one, { stage, waits: 0, shown: 0, until: Math.max(one.until, now + one.least) });
        else if (late) return end();
      }
    } else {
      one.shown += 1;
      // The first picture holds the desk and Home at once, and a very large window needs a while for it: what moves starts from there, so that it never jumps.
      if (one.desk && one.least === LEAST.out.first && one.shown === 2) one.until = Math.max(one.until, now + one.least - 40);
      const left = one.take.ms - one.at;
      one.at += Math.min(50, Math.max(0, now - one.last)) * Math.max(one.pace, left / Math.max(16, one.until - now));
      if (one.change && one.at >= one.take.front) {
        one.at = one.take.front;
        const change = one.change;
        one.change = null;
        paint(one, now);
        change();
        fit();
        if (one.take === LOADS || one.take === LOADS_FIRST) one.waits = performance.now();
      }
      if (one.at >= one.take.ms) return end();
    }
    one.last = now;
    paint(one, now);
    syncPointer(one);
    raf = requestAnimationFrame(step);
  };
  const key = (e: KeyboardEvent): void => {
    if (!run || run.holds || e.repeat || /^(Shift|Meta|Control|Alt)$/.test(e.key)) return;
    // Any key ends the reveal immediately and passes straight through to the mounted desk (never swallowed).
    end();
  };
  const block = (e: PointerEvent): void => {
    // A press on a still-covered spot reveals the desk immediately without clicking unseen controls underneath.
    e.preventDefault();
    e.stopPropagation();
    if (!run?.holds) end();
  };
  const press = (e: PointerEvent): void => {
    Object.assign(hand, { x: e.clientX, y: e.clientY });
    if (run && !run.change && !over.contains(e.target as Node | null)) end();
  };
  const moved = (e: PointerEvent): void => {
    Object.assign(hand, { x: e.clientX, y: e.clientY });
    if (run) syncPointer(run);
  };
  /** A desk that goes, or that nobody sees any more, is never what somebody means, whatever the browser finds under the pointer. */
  const gone = (e: Event): void => {
    const desk = e.target instanceof Element ? e.target.closest<HTMLElement>('.summit') : null;
    if (!desk || !(desk.matches(`.leaving,${RESTING}`) || outermost(desk))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // As on the canvas over it: whoever presses doesn't want to wait for it.
    if (e.type === 'pointerdown' && run && !run.holds) end();
  };
  const twice = (e: MouseEvent): void => {
    if (e.timeStamp - pressed.at >= ONE_PRESS || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 8) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const resized = (): void => {
    if (!run || switching) return;
    if (innerWidth !== run.size.w || innerHeight !== run.size.h) end();
  };
  over.addEventListener('pointerdown', block);
  for (const kind of PRESSES) window.addEventListener(kind, gone, true);
  for (const kind of ['pointerdown', 'mousedown', 'click'] as const) window.addEventListener(kind, twice, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointerdown', press, { capture: true, passive: true });
  window.addEventListener('pointermove', moved, { capture: true, passive: true });
  window.addEventListener('resize', resized, true);

  return {
    go(to, change, there) {
      end();
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!to || !pen || (calm && !there)) return false;
      fit();
      if (calm) pen.clearRect(0, 0, canvas.width, canvas.height);
      const now = performance.now(),
        time = been[to] && !there ? 'again' : 'first',
        may = MOST[to][time],
        least = LEAST[to][time],
        k = devicePixelRatio;
      been[to] = true;
      pressed = { at: now, ...hand };
      const atDoor = door(),
        // What is left is measured and kept while it still stands.
        left = to === 'out' ? measure(document, 1, k, canvas.width, canvas.height, atDoor) : null,
        stay = left && willStay();
      run = {
        take: to === 'in' ? (time === 'first' ? LOADS_FIRST : LOADS) : BACK,
        stage: bare(atDoor),
        change,
        at: 8,
        pace: 1,
        until: now + may,
        least,
        last: now,
        waits: 0,
        shown: 0,
        size: { w: innerWidth, h: innerHeight },
        desk: null,
        holds: null,
        calm,
      };
      way.runs = true;
      over.hidden = false;
      over.style.pointerEvents = 'auto';
      let paintedAt = now;
      // Switch screens immediately at t=0 so data fetches and already-mounted <Activity> rooms appear on Frame 1.
      // Ignore synthetic resize events fired synchronously by openSize() inside change().
      run.change = null;
      switching = true;
      let desk: Stays | null = null;
      leaves = stay && deskAsItIs();
      way.settled = () => void (desk ??= stay?.('at once') ?? null);
      try {
        change();
      } finally {
        switching = false;
        way.settled = null;
        // One that stands already gives it back when it goes (`enter/stays.ts`).
        if (!desk) leaves?.letGo();
        leaves = null;
      }
      fit();
      run.size = { w: innerWidth, h: innerHeight };
      if (to === 'out') {
        homeRests();
        desk ??= stay?.() ?? null;
        const at = door(),
          home = bare(at).door;
        // Its files were let go, or another room stands there: nothing is left that could be folded away.
        if (!desk || !left) {
          end();
          return true;
        }
        Object.assign(run, { desk, stage: { ...left, door: home } });
        if (there) run.holds = { there, since: performance.now() };
      }
      paintedAt = performance.now();
      run.last = paintedAt;
      run.until = Math.max(run.until, paintedAt + least);
      if (to === 'in') {
        const stage = stands() ? measure(document, 1, k, canvas.width, canvas.height, atDoor) : null;
        if (stage) run.stage = stage;
        else run.waits = paintedAt;
      }
      paint(run, paintedAt);
      syncPointer(run);
      raf = requestAnimationFrame(step);
      return true;
    },
    close() {
      end();
      for (const kind of ['pointerdown', 'mousedown', 'click'] as const) window.removeEventListener(kind, twice, true);
      over.removeEventListener('pointerdown', block);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
      for (const kind of PRESSES) window.removeEventListener(kind, gone, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('resize', resized, true);
      over.remove();
    },
  };
}

deskHere(openWay);
