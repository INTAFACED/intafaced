/**
 * Back leads from the desk to the film. Chrome's own button leaves out every page that opened the next one before anybody pressed something on it, and a
 * wheel is no press. Whoever only scrolled through the film got nothing from Back, or the page before it, where they had typed their code.
 *
 * A page can still go back there by itself. So the first press on the desk puts a second step for the same desk on top of the one they arrived at. Back
 * leads to the first one, and from there this goes on to the film. Whoever presses Back before anything on the desk still meets the browser's rule.
 */

/** The step they arrived at, in this tab: it holds after a reload too. */
const ARRIVED = 'intafaced.next.film.behind';
const PRESSES = ['pointerdown', 'pointerup', 'keydown', 'keyup'] as const;

const step = (): string | null => window.navigation?.currentEntry?.key ?? null;
const arrivedAt = (): string | null => {
  try {
    return sessionStorage.getItem(ARRIVED);
  } catch {
    return null;
  }
};

/** `came`: they come from the film just now. For everybody else nothing is added; whoever came before a reload still gets back. */
export function filmBehind(came: boolean): void {
  if (came) {
    const press = (): void => {
      // Escape or a lone Ctrl is no press to the browser, and a step added then would be left out as well.
      if (navigator.userActivation?.hasBeenActive === false) return;
      for (const one of PRESSES) window.removeEventListener(one, press, true);
      const at = step();
      if (at === null || !window.navigation?.canGoBack) return;
      try {
        sessionStorage.setItem(ARRIVED, at);
      } catch {
        // Without it nobody could tell the first step from any other.
        return;
      }
      history.pushState(history.state, '');
    };
    for (const one of PRESSES) window.addEventListener(one, press, true);
  }
  window.addEventListener('popstate', () => {
    const at = step();
    if (at !== null && at === arrivedAt()) history.back();
  });
}
