export const WIDE = '(min-width: 1024px)';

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
