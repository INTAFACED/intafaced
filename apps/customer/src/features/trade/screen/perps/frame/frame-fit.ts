import { observeResize } from '../../../../../shared/outside';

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
  return observeResize(document.documentElement, fit);
}

export function noticesBelowHead(head: HTMLDivElement | null) {
  const shared = head?.parentElement?.parentElement;
  if (!head || !shared || typeof window === 'undefined') return;
  const place = () => shared.style.setProperty('--toasts-start', `${Math.max(0, head.getBoundingClientRect().bottom)}px`);
  place();
  const stop = observeResize(head, place);
  return () => {
    stop();
    shared.style.removeProperty('--toasts-start');
  };
}
