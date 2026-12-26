/**
 * Whoever comes from the film goes on seeing its last picture until ours stands. A browser keeps the page before on the screen for as long as a sheet that
 * blocks the new one is on its way, so the head script (`app/boot.ts`) asks for one that the server answers late (`/hold.css`), and this drops it in the
 * very moment there is something to see.
 */
export const HELD = 'film-held';
let first = false;

/** Before anything on the page is measured. Does nothing for everybody else. */
export function letSee(): void {
  const held = document.getElementById(HELD);
  if (!held) return;
  held.remove();
  first = true;
  queueMicrotask(() => (first = false));
}
/** Whether what is drawn right now is the first picture they see of us. It stands there at once, and nothing comes in from an edge. */
export const firstPicture = (): boolean => first;
