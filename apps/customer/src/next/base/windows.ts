/** Windows of our own beside this one, as a chart on a second screen. While one is open, prices go on being drawn behind it. */
export const beside = new Set<Window>();
const open = (): Window | undefined => [...beside].find((w) => !w.closed && !w.document.hidden);
/** Home and the desk stand in one page, each in a frame of its own, and the browser calls both of them visible. So the frame that lies behind is told. */
let behind = false;
const ears = new Set<() => void>();
export function layBehind(now: boolean): void {
  if (now === behind) return;
  behind = now;
  for (const f of Array.from(ears)) f();
}
/** Nobody sees this page itself: it is in another tab, or behind the other screen. Nothing is drawn then. */
export const away = (): boolean => typeof document !== 'undefined' && (document.hidden || behind);
/** Hears whenever `away` may have changed. */
export function onAway(f: () => void): () => void {
  ears.add(f);
  document.addEventListener('visibilitychange', f);
  return () => {
    ears.delete(f);
    document.removeEventListener('visibilitychange', f);
  };
}
/** Nobody sees any window of ours. */
export const unseen = (): boolean => away() && ![...beside].some((w) => !w.closed);
/** The window that still gets frames: a hidden one gets none, and its timers come once a second. */
export const seen = (): Window | undefined => (typeof document === 'undefined' ? undefined : document.hidden ? open() : window);
