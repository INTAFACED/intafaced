import { stoodAt } from '../base/first-picture';
import { onceSeen } from '../base/windows';

/** So soon after the desk stands nobody has seen it yet and answered: what comes then was meant for the film. */
const FIRST_MS = 400;
/** So short a rest ends the wheel, and so long it goes on at most. */
const REST_MS = 250,
  MOST_MS = 2_000;
/** Nothing is held back for longer than this, also where no desk comes. */
const OVER_MS = 12_000;
const PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;

const swallow = (e: Event): void => {
  e.preventDefault();
  e.stopImmediatePropagation();
};

/**
 * Whoever comes from the film came by scrolling or by a press, and the hand goes on for a moment when the desk already stands. What it does then belongs
 * to the film. The last turns of the wheel would press a chart's candles together, and the second click of a double click on "Open desk" would open the
 * search, which stands in the same place. Either would count as the first thing somebody does here. While the film's last picture still stands there,
 * all of it is the film's.
 */
export function lastOfTheFilm(): void {
  onceSeen(() => {
    const seen = performance.now();
    /** Since when they see the desk. Null: not yet. */
    const since = (): number | null => {
      const stood = stoodAt();
      return stood === null ? null : Math.max(stood, seen);
    };
    let turned = 0,
      held = false;
    // Each has the hand's own time: while the desk is being built, turns and presses wait in a row and come later than they were made.
    const turn = (e: WheelEvent): void => {
      const from = since();
      if (from !== null && e.timeStamp > Math.min(Math.max(from + FIRST_MS, turned + REST_MS), from + MOST_MS))
        return window.removeEventListener('wheel', turn, true);
      turned = e.timeStamp;
      swallow(e);
    };
    const press = (e: Event): void => {
      // A press by a program, such as a reader's, waits for nothing.
      if (!e.isTrusted) return;
      const from = since(),
        early = from === null || e.timeStamp <= from + FIRST_MS;
      if (e.type === 'pointerdown') held = early;
      // A press that began too early is none of the desk's, also when the finger comes up later.
      if (early || held) return swallow(e);
      for (const one of PRESS) window.removeEventListener(one, press, true);
    };
    window.addEventListener('wheel', turn, { capture: true, passive: false });
    for (const one of PRESS) window.addEventListener(one, press, true);
    setTimeout(() => {
      window.removeEventListener('wheel', turn, true);
      for (const one of PRESS) window.removeEventListener(one, press, true);
    }, OVER_MS);
  });
}
