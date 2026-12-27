// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { filmBehind } from './film-behind';

/** The browser's own steps: the film, then the desk they arrived at. */
let steps: string[], at: number, active: boolean;
const goes = (to: number): void => {
  at = to;
  window.dispatchEvent(new Event('popstate'));
};
const press = (type = 'pointerdown'): void => void window.dispatchEvent(new Event(type));
/** Chrome's button leaves out the film (step 0), so it reaches only what stands on this page. */
const backButton = (): void => {
  if (at > 1) goes(at - 1);
};
const away: (() => void)[] = [];
const opens = (came: boolean): void => {
  const adds = vi.spyOn(window, 'addEventListener');
  filmBehind(came);
  for (const [type, f, how] of adds.mock.calls) away.push(() => window.removeEventListener(type, f as EventListener, how));
  adds.mockRestore();
};
beforeEach(() => {
  [steps, at, active] = [['film', 'arrived'], 1, true];
  sessionStorage.clear();
  Object.defineProperty(window, 'navigation', {
    configurable: true,
    value: {
      get currentEntry() {
        return { key: steps[at] };
      },
      get canGoBack() {
        return at > 0;
      },
    },
  });
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: {
      get hasBeenActive() {
        return active;
      },
    },
  });
  vi.spyOn(history, 'pushState').mockImplementation(() => {
    steps = [...steps.slice(0, at + 1), `own ${at}`];
    at++;
  });
  vi.spyOn(history, 'back').mockImplementation(() => {
    at--;
  });
});
afterEach(() => {
  for (const off of away.splice(0)) off();
  vi.restoreAllMocks();
});

// Catches: whoever scrolled through the film and pressed something on the desk got nothing from Back, or the page where they had typed their code
// (27 Dec 2026).
test('after a press on the desk Back leads to the film, also from another room and after a reload', () => {
  opens(true);
  active = false;
  press('keydown');
  expect(at).toBe(1);
  active = true;
  press();
  press();
  expect([at, steps.length]).toEqual([2, 3]);
  // Another room, and back to the desk: that is still the desk.
  history.pushState(null, '');
  backButton();
  expect(steps[at]).toBe('own 1');
  for (const off of away.splice(0)) off();
  opens(false);
  backButton();
  expect(steps[at]).toBe('film');
});

// Catches: a step more in the browser of somebody who doesn't come from the film, or who has nothing behind them.
test('for everybody else nothing is added, and Back is the browser\u2019s own', () => {
  opens(false);
  press();
  expect(steps.length).toBe(2);
  goes(1);
  expect(history.back).not.toHaveBeenCalled();
  [steps, at] = [['arrived'], 0];
  opens(true);
  press();
  expect(steps).toEqual(['arrived']);
});
