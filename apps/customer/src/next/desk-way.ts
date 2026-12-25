/**
 * The way from Home into the desk and back, tied to this page. What it draws is in `enter/load.ts`; here is only when the two change places and
 * where the desk stands. The app draws one of them at a time, so the desk is built under the closed canvas, and then loads where it stands.
 */
import { BACK, LOADS, LOADS_FIRST, measure, waiting, type Place, type Stage, type Take } from './enter/load';

/** First visit keeps its full outward welcoming hairline (~760 ms); repeated visits and Home return stay crisp at ~85 ms. */
const MOST = { first: 840, again: 90, back: 85 },
  LEAST = { first: 600, again: 70, back: 70 };
/** The canvas never stays closed longer than this for a desk that has nothing to draw: then it opens on what the desk says. */
const PATIENCE = 600;

export interface Way {
  /** False: this person asked for less movement, and nothing was called. */
  go(to: 'in' | 'out', change: () => void): boolean;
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
}

const door = (): Place => {
  const r = document.querySelector('.glass .door')?.getBoundingClientRect();
  return r?.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : { x: 14, y: innerHeight - 80, w: 58, h: 66 };
};
/** It stands as soon as its boxes are in the DOM — never blocked on network market fetches or every secondary chart canvas. */
const stands = (): boolean => document.querySelector('.summit .box:not([hidden]) .panel') !== null;

export function openWay(): Way {
  let run: Run | null = null,
    raf = 0,
    switching = false,
    been = false;
  const hand = { x: -1, y: -1 };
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
    over.style.zoom = String(1 / (Number(document.documentElement.style.zoom) || 1));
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
    over.hidden = true;
  };
  const paint = (one: Run, now: number): void => {
    if (!one.waits) return one.take.paint(pen!, one.at, one.stage);
    waiting(pen!, now - one.waits, one.stage);
  };
  const syncPointer = (one: Run): void => {
    // Only let clicks pass through after 2 distinct painted frames of the switched screen so a queued double-click never hits unseen controls.
    over.style.pointerEvents =
      one.change || one.waits || one.shown < 2 || !one.take.shows(one.at, one.stage, hand.x, hand.y) ? 'auto' : 'none';
  };
  const step = (now: number): void => {
    raf = 0;
    const one = run;
    if (!one) return;
    if (one.waits) {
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
    if (!run || e.repeat || /^(Shift|Meta|Control|Alt)$/.test(e.key)) return;
    // Any key ends the reveal immediately and passes straight through to the mounted desk (never swallowed).
    end();
  };
  const block = (e: PointerEvent): void => {
    // A press on a still-covered spot reveals the desk immediately without clicking unseen controls underneath.
    e.preventDefault();
    e.stopPropagation();
    end();
  };
  const press = (e: PointerEvent): void => {
    if (run && !run.change && !over.contains(e.target as Node | null)) end();
  };
  const moved = (e: PointerEvent): void => {
    Object.assign(hand, { x: e.clientX, y: e.clientY });
    if (run) syncPointer(run);
  };
  const resized = (): void => {
    if (!run || switching) return;
    if (innerWidth !== run.size.w || innerHeight !== run.size.h) end();
  };
  over.addEventListener('pointerdown', block);
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointerdown', press, { capture: true, passive: true });
  window.addEventListener('pointermove', moved, { capture: true, passive: true });
  window.addEventListener('resize', resized);

  return {
    go(to, change) {
      end();
      if (!pen || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      fit();
      const now = performance.now(),
        first = to === 'in' && !been,
        may = to === 'out' ? MOST.back : first ? MOST.first : MOST.again,
        least = to === 'out' ? LEAST.back : first ? LEAST.first : LEAST.again;
      been ||= to === 'in';
      const take = to === 'in' ? (first ? LOADS_FIRST : LOADS) : BACK;
      const atDoor = door();
      run = {
        take,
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
      };
      over.hidden = false;
      over.style.pointerEvents = 'auto';
      let paintedAt = now;
      // Switch screens immediately at t=0 so data fetches and already-mounted <Activity> rooms appear on Frame 1.
      // Ignore synthetic resize events fired synchronously by openSize() inside change().
      run.change = null;
      switching = true;
      try {
        change();
      } finally {
        switching = false;
      }
      fit();
      run.size = { w: innerWidth, h: innerHeight };
      paintedAt = performance.now();
      run.last = paintedAt;
      if (to === 'in') {
        run.until = Math.max(run.until, paintedAt + least);
        const k = devicePixelRatio;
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
      over.removeEventListener('pointerdown', block);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('resize', resized);
      over.remove();
    },
  };
}
