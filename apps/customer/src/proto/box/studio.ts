import { useSyncExternalStore } from 'react';
import { TRIAL } from './trial';

type StudioState = { open: boolean; start: string };
let state: StudioState = { open: false, start: '' };
const listeners = new Set<() => void>();
const set = (next: StudioState) => {
  state = next;
  for (const listener of listeners) listener();
};
export const useStudio = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
    () => state,
  );
export const openStudio = (start = '') => set({ open: true, start });
export const closeStudio = () => set({ open: false, start: '' });

function openFromLink() {
  const link = location.hash;
  if (!link.startsWith('#box-theme=')) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  openStudio(link);
}
if (TRIAL && typeof window !== 'undefined') {
  openFromLink();
  window.addEventListener('hashchange', openFromLink);
}

const GLIDE_MS = 300;
export function glideTo(el: HTMLElement, above = 0) {
  const pane = el.closest<HTMLElement>('.bxt-scroll, .bxt-main');
  if (!pane) return;
  const seen = pane.getBoundingClientRect();
  const own = el.getBoundingClientRect();
  const room = 60;
  const most = own.top - seen.top - above;
  const by =
    own.top < seen.top ? own.top - seen.top - 8 : own.bottom > seen.bottom - room ? Math.min(own.bottom - seen.bottom + room, most) : 0;
  if (!by) return;
  const from = pane.scrollTop;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    pane.scrollTop = from + by;
    return;
  }
  const began = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - began) / GLIDE_MS));
    pane.scrollTop = from + by * (1 - (1 - t) ** 3);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
