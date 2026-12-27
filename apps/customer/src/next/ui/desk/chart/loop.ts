import { opensAhead } from '../../../../data/page-away';

/** One loop for all charts of a window. It runs only while a chart has something to draw, and each chart is drawn once a frame. */
export interface Drawn {
  /** True: draw me again in the next frame. */
  frame(now: number): boolean;
}
/** A chart that was moved to a window of its own keeps moving when the first window is hidden: each window has its own clock. */
const clocks = new Map<Window, { waiting: Set<Drawn>; asked: boolean }>();
/**
 * A page that opens ahead of somebody has no frames until they see it. Its charts are drawn all the same, one at a time, so that the first
 * picture is the whole desk and what plays in front of it never waits for a chart.
 */
const AHEAD_MS = 40;
function ask(win: Window): void {
  const clock = clocks.get(win);
  if (!clock || clock.asked) return;
  clock.asked = true;
  const draw = (now: number) => {
    clock.asked = false;
    const these = opensAhead() ? [...clock.waiting].slice(0, 1) : [...clock.waiting];
    for (const one of these) clock.waiting.delete(one);
    for (const one of these) if (one.frame(now)) clock.waiting.add(one);
    if (clock.waiting.size) ask(win);
    else if (win !== window) clocks.delete(win);
  };
  if (opensAhead()) setTimeout(() => draw(performance.now()), AHEAD_MS);
  else win.requestAnimationFrame(draw);
}
export function wake(one: Drawn, win: Window): void {
  let clock = clocks.get(win);
  if (!clock) {
    clock = { waiting: new Set(), asked: false };
    clocks.set(win, clock);
  }
  clock.waiting.add(one);
  ask(win);
}
export function rest(one: Drawn): void {
  for (const clock of clocks.values()) clock.waiting.delete(one);
}

/** A value that a small component follows without its parent. */
export class Slot<T> {
  private value: T;
  private readonly ears = new Set<() => void>();
  constructor(first: T) {
    this.value = first;
  }
  read = (): T => this.value;
  watch = (hear: () => void): (() => void) => {
    this.ears.add(hear);
    return () => void this.ears.delete(hear);
  };
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const hear of this.ears) hear();
  }
}
