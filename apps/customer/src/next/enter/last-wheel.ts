import { stoodAt } from '../base/first-picture';
import { onceSeen } from '../base/windows';

/** So soon after the desk stands the wheel may come for the first time, so short a rest ends it, and so long it goes on at most. */
const FIRST_MS = 400,
  REST_MS = 250,
  MOST_MS = 2_000;
/** Nothing is held back for longer than this, also where no desk comes. */
const OVER_MS = 12_000;

/**
 * Whoever comes from the film came by scrolling, and the wheel turns on for a moment when the desk already stands. Those last turns belong to the film:
 * over a chart they would press its candles together, and anywhere they would count as the first thing somebody does here. The first rest ends it. While
 * the film's last picture still stands there, every turn is the film's.
 */
export function lastOfTheWheel(): void {
  onceSeen(() => {
    const seen = performance.now();
    let turned = 0;
    const hear = (e: WheelEvent): void => {
      const stood = stoodAt(),
        from = stood === null ? null : Math.max(stood, seen);
      // The hand's own time: while the desk is being built, turns wait in a row and come later than they were made.
      if (from !== null && e.timeStamp > Math.min(Math.max(from + FIRST_MS, turned + REST_MS), from + MOST_MS)) return end();
      turned = e.timeStamp;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const end = (): void => {
      window.removeEventListener('wheel', hear, true);
      clearTimeout(over);
    };
    const over = setTimeout(end, OVER_MS);
    window.addEventListener('wheel', hear, { capture: true, passive: false });
  });
}
