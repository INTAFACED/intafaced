/** A window whose panels sit side by side; narrower, they stack (the stylesheets' `room` container has the same edge). */
export const WIDE = '(min-width: 1024px)';

/**
 * Sets the room's own height to the window below the point it starts at, less the space the page keeps under the room
 * (the desk template's gutter, inside the app's main), so the frame fills the screen and the page doesn't scroll; on a
 * phone the stylesheet lets it grow with its panels instead.
 */
export function fitToWindow(el: HTMLDivElement | null) {
  if (!el || typeof window === 'undefined') return;
  const fit = () => {
    const box = el.getBoundingClientRect();
    const end = el.closest('main')?.getBoundingClientRect().bottom ?? box.bottom;
    el.style.setProperty('--pd-top', `${Math.max(0, box.top + window.scrollY)}px`);
    el.style.setProperty('--pd-below', `${Math.max(0, end - box.bottom)}px`);
  };
  fit();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(fit);
  watch.observe(document.documentElement);
  return () => watch.disconnect();
}
