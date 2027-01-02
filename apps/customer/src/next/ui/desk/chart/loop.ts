import { opensAhead } from '../../../../data/page-away.ts';

/** One loop for all charts of a window. It runs only while a chart has something to draw, and each chart is drawn once a frame. */
export interface Drawn {
  /** True: draw me again in the next frame. */
  frame(now: number): boolean;
}
/** A chart that was moved to a window of its own keeps moving when the first window is hidden: each window has its own clock. */
const clocks = new Map<Window, { waiting: Set<Drawn>; asked: boolean; doc?: Document; onVis?: () => void }>();
/** A page that opens ahead of somebody has no frames until they see it. Its charts are drawn all the same, so that its first picture is the whole desk. */
function ask(win: Window): void {
  const clock = clocks.get(win);
  if (!clock || clock.asked) return;
  if (win.document?.hidden && !opensAhead()) return;
  clock.asked = true;
  const draw = (now: number) => {
    clock.asked = false;
    if (win.document?.hidden && !opensAhead()) return;
    const these = clock.waiting;
    clock.waiting = new Set();
    for (const one of these) if (one.frame(now)) clock.waiting.add(one);
    if (clock.waiting.size) ask(win);
    else if (typeof window !== 'undefined' && win !== window) {
      if (clock.onVis && typeof clock.doc?.removeEventListener === 'function')
        clock.doc.removeEventListener('visibilitychange', clock.onVis);
      clocks.delete(win);
    }
  };
  if (opensAhead()) setTimeout(() => draw(performance.now()));
  else win.requestAnimationFrame(draw);
}
export function wake(one: Drawn, win: Window): void {
  let clock = clocks.get(win);
  if (!clock) {
    clock = { waiting: new Set(), asked: false };
    clocks.set(win, clock);
  }
  const doc = win.document;
  if (doc && clock.doc !== doc && typeof doc.addEventListener === 'function') {
    if (clock.onVis && typeof clock.doc?.removeEventListener === 'function') clock.doc.removeEventListener('visibilitychange', clock.onVis);
    const onVis = () => {
      if (!doc.hidden && clock.waiting.size) ask(win);
    };
    clock.doc = doc;
    clock.onVis = onVis;
    doc.addEventListener('visibilitychange', onVis);
  }
  clock.waiting.add(one);
  ask(win);
}
export function rest(one: Drawn): void {
  for (const clock of clocks.values()) clock.waiting.delete(one);
}
