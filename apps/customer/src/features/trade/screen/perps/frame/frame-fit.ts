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

/**
 * On a phone the desk's head (its top bar and the bar of its parts) stays at the top, and its order notices come in just
 * under it, never over the keys a trader presses next (issue 13316): the head's foot, in the window, is set as the kit's
 * --toasts-start on the box the notices' region shares with the room.
 */
export function noticesBelowHead(head: HTMLDivElement | null) {
  const shared = head?.parentElement?.parentElement;
  if (!head || !shared || typeof window === 'undefined') return;
  const place = () => shared.style.setProperty('--toasts-start', `${Math.max(0, head.getBoundingClientRect().bottom)}px`);
  place();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(place);
  watch.observe(head);
  return () => {
    watch.disconnect();
    shared.style.removeProperty('--toasts-start');
  };
}
