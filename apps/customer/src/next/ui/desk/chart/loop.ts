/** One loop for all charts of a window. It runs only while a chart has something to draw, and each chart is drawn once a frame. */
export interface Drawn {
  /** True: draw me again in the next frame. */
  frame(now: number): boolean;
}
/** A chart that was moved to a window of its own keeps moving when the first window is hidden: each window has its own clock. */
const clocks = new Map<Window, { waiting: Set<Drawn>; asked: boolean }>();
function ask(win: Window): void {
  const clock = clocks.get(win);
  if (!clock || clock.asked) return;
  clock.asked = true;
  win.requestAnimationFrame((now) => {
    clock.asked = false;
    const these = clock.waiting;
    clock.waiting = new Set();
    for (const one of these) if (one.frame(now)) clock.waiting.add(one);
    if (clock.waiting.size) ask(win);
    else if (win !== window) clocks.delete(win);
  });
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
