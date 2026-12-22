export const PAINT_GAP_MS = 100;
export const HIDDEN_PAINT_GAP_MS = 1_000;

export interface PacedPaint {
  ask(): void;
  drop(): void;
}
interface Waiting {
  paintedAt: number;
  readonly paint: () => void;
}

const waiting = new Set<Waiting>();
let timer: ReturnType<typeof setTimeout> | undefined;
let watchingPage = false;

const page = () => (typeof document === 'undefined' ? null : document);
const gap = () => (page()?.visibilityState === 'hidden' ? HIDDEN_PAINT_GAP_MS : PAINT_GAP_MS);
const waitOf = (one: Waiting) => Math.max(0, one.paintedAt + gap() - performance.now());

function book() {
  clearTimeout(timer);
  timer = waiting.size === 0 ? undefined : setTimeout(paintOne, Math.min(...[...waiting].map(waitOf)));
}

function paintOne() {
  for (const one of waiting) {
    if (waitOf(one) > 0) continue;
    paint(one);
    break;
  }
  book();
}

function paint(one: Waiting) {
  waiting.delete(one);
  one.paintedAt = performance.now();
  one.paint();
}

export function pacedPaint(run: () => void): PacedPaint {
  const one: Waiting = { paintedAt: -Infinity, paint: run };
  return {
    ask: () => {
      if (waiting.has(one)) return;
      if (waitOf(one) === 0) return paint(one);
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
