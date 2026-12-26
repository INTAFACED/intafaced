import { opensAhead, pageAway } from '../../data/page-away.ts';

/** Windows of our own beside this one, as a chart on a second screen. While one is open, prices go on being drawn behind it. */
export const beside = new Set<Window>();
/** Nobody sees this page itself: it is in another tab. Nothing is drawn then. */
export const away = pageAway;
/** In the next frame. A page that opens ahead has none before somebody sees it, so there it is the next moment. What it returns calls it off. */
export function nextFrame(f: () => void, win: Window = window): () => void {
  if (opensAhead()) {
    const soon = setTimeout(f);
    return () => clearTimeout(soon);
  }
  const frame = win.requestAnimationFrame(f);
  return () => win.cancelAnimationFrame(frame);
}
/** Hears whenever `away` may have changed. */
export function onAway(f: () => void): () => void {
  document.addEventListener('visibilitychange', f);
  return () => document.removeEventListener('visibilitychange', f);
}
/** Once somebody sees the page: at once, except where it opens ahead of them. What it returns calls it off. */
export function onceSeen(f: () => void): () => void {
  if (!opensAhead()) {
    f();
    return () => undefined;
  }
  document.addEventListener('prerenderingchange', f, { once: true });
  return () => document.removeEventListener('prerenderingchange', f);
}
/** Nobody sees any window of ours. */
export const unseen = (): boolean => away() && ![...beside].some((w) => !w.closed);
