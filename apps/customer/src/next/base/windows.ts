/** Windows of our own beside this one, as a chart on a second screen. While one is open, prices go on being drawn behind it. */
export const beside = new Set<Window>();
/** Nobody sees this page itself: it is in another tab. Nothing is drawn then. */
export const away = (): boolean => typeof document !== 'undefined' && document.hidden;
/** Hears whenever `away` may have changed. */
export function onAway(f: () => void): () => void {
  document.addEventListener('visibilitychange', f);
  return () => document.removeEventListener('visibilitychange', f);
}
/** Nobody sees any window of ours. */
export const unseen = (): boolean => away() && ![...beside].some((w) => !w.closed);
