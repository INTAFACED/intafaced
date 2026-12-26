/**
 * Whoever comes from the film goes on seeing its last picture until ours stands: a browser keeps the page before for as long as the new one draws
 * nothing. The head script (`app/boot.ts`) hides the page for them, and this shows it in the very moment there is something on it.
 */
let first = false;

/** Before anything on the page is measured: hidden, it has no sizes. Does nothing for everybody else. */
export function letSee(): void {
  const { style } = document.documentElement;
  if (style.display !== 'none') return;
  style.removeProperty('display');
  first = true;
  queueMicrotask(() => (first = false));
}
/** Whether what is drawn right now is the first picture they see of us. It stands there at once, and nothing comes in from an edge. */
export const firstPicture = (): boolean => first;
