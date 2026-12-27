import { stoodAt } from '../base/first-picture';
import { onceSeen } from '../base/windows';

/** So soon after the desk stands nobody has seen it yet and answered: what comes then was meant for the film. */
const FIRST_MS = 400;
/** A scroll runs out longer than a press: so long none is the desk's, then a rest so short ends it, and so long it goes on at most, on a trackpad. */
const SCROLL_MS = 800,
  REST_MS = 250,
  MOST_MS = 4_000;
/** Nothing is held back for longer than this, also where no desk comes. */
const OVER_MS = 12_000;
const TOUCH = ['touchstart', 'touchmove'] as const;
const PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;

const swallow = (e: Event): void => {
  e.preventDefault();
  e.stopImmediatePropagation();
};

/**
 * Whoever comes from the film came by scrolling or by a press, and the hand goes on for a moment when the desk already stands. What it does then belongs
 * to the film. The last turns of the wheel would press a chart's candles together, and the second click of a double click on "Open desk" would open the
 * search, which stands in the same place. Either would count as the first thing somebody does here. Before the desk stands no press is held back: what
 * is there then, such as a word that it couldn't load, can be pressed at once.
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
      held = false,
      touched = false;
    // Each has the hand's own time: while the desk is being built, turns and presses wait in a row and come later than they were made.
    const turn = (e: WheelEvent): void => {
      const from = since(),
        until = from === null ? null : Math.min(Math.max(from + SCROLL_MS, turned + REST_MS), from + MOST_MS);
      if (until !== null && e.timeStamp > until) return window.removeEventListener('wheel', turn, true);
      turned = e.timeStamp;
      // Also before the desk stands: its lists may be there already, behind the film's picture.
      swallow(e);
    };
    const press = (e: Event): void => {
      const from = since();
      // A press by a program, such as a reader's, waits for nothing.
      if (!e.isTrusted || from === null) return;
      const early = e.timeStamp <= from + FIRST_MS;
      if (e.type === 'pointerdown') held = early;
      // A press that began too early is none of the desk's, also when the finger comes up later.
      if (early || held) return swallow(e);
      for (const one of PRESS) window.removeEventListener(one, press, true);
    };
    // A finger that came down too early scrolls nothing, for as long as it stays down.
    const touch = (e: TouchEvent): void => {
      const from = since();
      if (from === null) return;
      if (e.type === 'touchstart') {
        touched = e.timeStamp <= from + SCROLL_MS;
        if (!touched) for (const one of TOUCH) window.removeEventListener(one, touch, true);
      } else if (touched && e.cancelable) e.preventDefault();
    };
    window.addEventListener('wheel', turn, { capture: true, passive: false });
    for (const one of TOUCH) window.addEventListener(one, touch, { capture: true, passive: false });
    for (const one of PRESS) window.addEventListener(one, press, true);
    setTimeout(() => {
      window.removeEventListener('wheel', turn, true);
      for (const one of TOUCH) window.removeEventListener(one, touch, true);
      for (const one of PRESS) window.removeEventListener(one, press, true);
    }, OVER_MS);
  });
}
