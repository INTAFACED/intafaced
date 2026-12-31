/**
 * Whoever comes from the film goes on seeing its last picture until ours stands. A browser keeps the page before on the screen for as long as a sheet that
 * blocks the new one is on its way, so the head script (`app/boot.ts`) asks for one that the server answers late (`/hold.css`), and this drops it in the
 * very moment there is something to see. After three seconds the desk's empty boxes stand there instead, and those go in the same moment.
 */
export const HELD = 'film-held';
export const STILL = 'film-still';
/** The desk's frame (`frame/`), which stands there for everybody else until the desk itself does. It goes by itself. */
export const FRAME = 'desk-frame';
export const framed = (): boolean => document.getElementById(FRAME) !== null;
let first = false,
  at: number | null = null;

/** Before anything on the page is measured. Does nothing for everybody else. */
export function letSee(): void {
  at ??= performance.now();
  const waits = [HELD, STILL].flatMap((id) => document.getElementById(id) ?? []);
  if (!waits.length) return;
  for (const one of waits) one.remove();
  first = true;
  queueMicrotask(() => (first = false));
}
/** Whether what is drawn right now is the first picture they see of us. It stands there at once, and nothing comes in from an edge. */
export const firstPicture = (): boolean => first;
/** When ours began to stand here. Null: they still look at the picture before it. */
export const stoodAt = (): number | null => at;
