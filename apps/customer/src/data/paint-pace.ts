export const PAINT_GAP_MS = 100;
export const UNSEEN_PAINT_GAP_MS = 1_000;
const FRAME_MS = 16;

export interface PacedPaint {
  ask(): void;
  drop(): void;
}
interface Waiting {
  paintedAt: number;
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
const waitOf = (one: Waiting) => Math.max(0, (unseen() ? UNSEEN_PAINT_GAP_MS : PAINT_GAP_MS) - msSince(one.paintedAt));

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
  const ready: Waiting[] = [];
  for (const one of waiting) {
    if (waitOf(one) === 0) ready.push(one);
  }
  for (const one of ready) paint(one);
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
  const one: Waiting = { paintedAt: -Infinity, paint: run };
  return {
    ask: () => {
      if (waiting.has(one)) return;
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
