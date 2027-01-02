export const PAINT_GAP_MS = 100;
export const UNSEEN_PAINT_GAP_MS = 1_000;
const FRAME_MS = 16;
/**
 * Each answer keeps its own pace, so in a market that runs they stood in sixty frames a second, a few in each, and the page was laid out and painted for every
 * one. Whatever could be painted so soon after the one that is due comes along with it: sooner than it would have, and never later. Not in a press, which
 * has to wait for as little as can be.
 */
export const COMES_ALONG_MS = 50;
/** A price gives way to a press for so long at most, counted from when it could have been painted. */
export const PRESS_FIRST_MS = 150;

export interface PacedPaint {
  ask(): void;
  drop(): void;
}
interface Waiting {
  paintedAt: number;
  askedAt: number;
  readonly paint: () => void;
}

const waiting = new Set<Waiting>();
let lastPaintAt = -Infinity;
let timer: ReturnType<typeof setTimeout> | undefined;
let frame: number | undefined;
let watchingPage = false;

const page = () => (typeof document === 'undefined' ? null : document);
const unseen = () => page()?.visibilityState === 'hidden';
function msSince(at: number) {
  const passed = performance.now() - at;
  const clockStartedAgain = passed < 0;
  return clockStartedAgain ? Infinity : passed;
}
function waitOf(one: Waiting) {
  if (unseen()) return Math.max(0, UNSEEN_PAINT_GAP_MS - msSince(one.paintedAt));
  const pace = PAINT_GAP_MS - msSince(one.paintedAt);
  return Math.max(0, pressed ? PRESS_FIRST_MS + Math.max(pace, -msSince(one.askedAt)) : pace);
}

/**
 * A new price moves the account, every list and every chart. One that lands in a press stood before the picture the hand waits for, and with it all of that
 * work. So it waits until that picture is drawn and the page has nothing left to do for the press. The newest price is the one that is painted then.
 */
let pressed = false;
let presses = 0;
function pressStarts(e: Event) {
  // A key that is held down repeats itself: that is no new press.
  if (unseen() || (e as KeyboardEvent).repeat) return;
  const mine = ++presses;
  pressed = true;
  const ends = () => {
    if (mine !== presses || !pressed) return;
    pressed = false;
    book();
  };
  setTimeout(ends, PRESS_FIRST_MS);
  // What a press starts may take several turns. The page is idle once all of it is done, and one more picture shows it.
  requestAnimationFrame(() => whenIdle(() => requestAnimationFrame(() => setTimeout(ends))));
}
function whenIdle(go: () => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go);
  else setTimeout(go);
}
if (typeof window !== 'undefined' && typeof requestAnimationFrame === 'function')
  for (const kind of ['pointerdown', 'keydown', 'click'] as const)
    window.addEventListener(kind, pressStarts, { capture: true, passive: true });

function book() {
  if (waiting.size === 0) return rest();
  if (frame !== undefined) return;
  clearTimeout(timer);
  timer = setTimeout(paintWithNextFrame, Math.min(...[...waiting].map(waitOf)));
}

function paintWithNextFrame() {
  if (unseen() || typeof requestAnimationFrame !== 'function') return paintOldest();
  frame = requestAnimationFrame(paintOldest);
  timer = setTimeout(paintOldest, UNSEEN_PAINT_GAP_MS);
}

function rest() {
  clearTimeout(timer);
  if (frame !== undefined) cancelAnimationFrame(frame);
  timer = frame = undefined;
}

function paintOldest() {
  rest();
  const waits = [...waiting].map((one) => [one, waitOf(one)] as const);
  const along = pressed ? 0 : COMES_ALONG_MS;
  if (waits.some(([, ms]) => ms === 0)) for (const [one, ms] of waits) if (ms <= along) paint(one);
  book();
}

function paint(one: Waiting) {
  waiting.delete(one);
  one.paintedAt = lastPaintAt = performance.now();
  one.paint();
}

export function paceStartsAfresh() {
  lastPaintAt = -Infinity;
}

export function pacedPaint(run: () => void): PacedPaint {
  const one: Waiting = { paintedAt: -Infinity, askedAt: -Infinity, paint: run };
  return {
    ask: () => {
      if (waiting.has(one)) return;
      one.askedAt = performance.now();
      const frameIsFree = waiting.size === 0 && msSince(lastPaintAt) >= FRAME_MS;
      if (frameIsFree && waitOf(one) === 0) return paint(one);
      waiting.add(one);
      book();
      if (watchingPage) return;
      watchingPage = true;
      page()?.addEventListener('visibilitychange', book);
    },
    drop: () => {
      if (waiting.delete(one)) book();
    },
  };
}
