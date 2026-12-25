/**
 * The way from Home into the desk and back, tied to this page. What it draws is in `enter/load.ts`; here is only when the two change places and
 * where the desk stands. The app draws one of them at a time, so the desk is built under the closed canvas, and then loads where it stands.
 */
import { BACK, LOADS, measure, waiting, type Place, type Stage, type Take } from './enter/load';

/** How much of its time the way in takes when it isn't the first of the visit, and how long it may take on a machine that is busy, in ms. */
const AGAIN = 0.67,
  MOST = { first: 180, again: 120, back: 90 },
  /** Non-blocking hairline trace lasts at least this long once the desk stands. */ LEAST = 100;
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
  last: number;
  /** Since when it waits for the desk to stand. */
  waits: number;
}

const door = (): Place => {
  const r = document.querySelector('.glass .door')?.getBoundingClientRect();
  return r?.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : { x: 14, y: innerHeight - 80, w: 58, h: 66 };
};
/** It stands as soon as its boxes are in the DOM — never blocked on network market fetches or every secondary chart canvas. */
const stands = (): boolean => document.querySelector('.summit .box:not([hidden]) .panel') !== null;

export function openWay(): Way {
  let run: Run | null = null,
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
    if (was?.change) was.change();
    over.hidden = true;
  };
  const paint = (one: Run, now: number): void => {
    if (!one.waits) return one.take.paint(pen!, one.at, one.stage);
    // Home is gone already, so the one light round the button goes on black.
    waiting(pen!, now - one.waits, one.stage);
    pen!.globalCompositeOperation = 'destination-over';
    pen!.fillStyle = 'rgb(5,6,6)';
    pen!.fillRect(0, 0, canvas.width, canvas.height);
    pen!.globalCompositeOperation = 'source-over';
  };
  const syncPointer = (one: Run): void => {
    // Only let clicks pass through where the desk is already visible; never allow blind clicks on hidden controls.
    over.style.pointerEvents = one.change || one.waits || !one.take.shows(one.at, one.stage, hand.x, hand.y) ? 'auto' : 'none';
  };
  const step = (now: number): void => {
    const one = run;
    if (!one) return;
    if (one.waits) {
      const late = now - one.waits > PATIENCE;
      if (stands() || late) {
        const { x, y, w, h } = one.stage.door,
          k = one.stage.k;
        const stage = measure(document, 1, k, canvas.width, canvas.height, { x: x / k, y: y / k, w: w / k, h: h / k });
        if (stage) Object.assign(one, { stage, waits: 0, until: Math.max(one.until, now + LEAST) });
        else if (late) return end();
      }
    } else {
      const left = one.take.ms - one.at;
      one.at += Math.min(50, Math.max(0, now - one.last)) * Math.max(one.pace, left / Math.max(16, one.until - now));
      if (one.change && one.at >= one.take.front) {
        one.at = one.take.front;
        const change = one.change;
        one.change = null;
        paint(one, now);
        change();
        fit();
        if (one.take === LOADS) one.waits = performance.now();
      }
      if (one.at >= one.take.ms) return end();
    }
    one.last = now;
    paint(one, now);
    syncPointer(one);
    requestAnimationFrame(step);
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
  over.addEventListener('pointerdown', block);
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointerdown', press, { capture: true, passive: true });
  window.addEventListener('pointermove', moved, { capture: true, passive: true });

  return {
    go(to, change) {
      end();
      if (!pen || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      fit();
      const now = performance.now(),
        first = to === 'in' && !been,
        may = to === 'out' ? MOST.back : first ? MOST.first : MOST.again;
      been ||= to === 'in';
      const take = to === 'in' ? LOADS : BACK;
      const atDoor = door();
      run = {
        take,
        stage: bare(atDoor),
        change,
        at: 8,
        pace: to === 'out' || first ? 1 : 1 / AGAIN,
        until: now + may,
        last: now,
        waits: 0,
      };
      over.hidden = false;
      over.style.pointerEvents = to === 'in' ? 'auto' : 'none';
      let paintedAt = now;
      // Switch screens immediately at t=0 so data fetches and already-mounted <Activity> rooms appear on Frame 1.
      run.change = null;
      change();
      fit();
      paintedAt = performance.now();
      run.last = paintedAt;
      if (to === 'in') {
        run.until = Math.max(run.until, paintedAt + LEAST);
        const k = devicePixelRatio;
        const stage = stands() ? measure(document, 1, k, canvas.width, canvas.height, atDoor) : null;
        if (stage) run.stage = stage;
        else run.waits = paintedAt;
      }
      paint(run, paintedAt);
      syncPointer(run);
      requestAnimationFrame(step);
      return true;
    },
    close() {
      end();
      over.removeEventListener('pointerdown', block);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', moved, true);
      over.remove();
    },
  };
}
