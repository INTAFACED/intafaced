import type { Startable } from '../shared/running';

/**
 * Back can bring a page out of the browser's memory exactly as it was left, most often in Safari: with the sign-in of that moment, a step
 * that has already led on, or the rooms of somebody who has signed out since. So it is loaded again, and shows nothing until then.
 */
export const cameBack: Startable = (() => {
  const shown = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    document.documentElement.style.visibility = 'hidden';
    location.reload();
  };
  return { start: () => addEventListener('pageshow', shown), stop: () => removeEventListener('pageshow', shown) };
})();
