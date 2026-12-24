import { useSyncExternalStore } from 'react';
import { betaShownHref } from './beta-volt';
import { betaMoveHidden } from './feature-registry';
import { loadPage, remembersNext } from './front';
import { inNext } from './next-paths';

let notOffered: { from: string; at: string } | null = null;
const notOfferedListeners = new Set<() => void>();
function setNotOffered(next: { from: string; at: string } | null) {
  if (notOffered?.from === next?.from && notOffered?.at === next?.at) return;
  notOffered = next;
  for (const listener of notOfferedListeners) listener();
}
const pathOf = (href: string) => href.split(/[?#]/)[0] || '/';
export function noteNotOffered(from: string, at: string) {
  setNotOffered(pathOf(from) === pathOf(at) ? null : { from: pathOf(from), at: pathOf(at) });
}
export function useNotOffered(path: string): string | null {
  const left = useSyncExternalStore(
    (listener) => {
      notOfferedListeners.add(listener);
      return () => notOfferedListeners.delete(listener);
    },
    () => notOffered,
  );
  return left && left.at === path ? left.from : null;
}

/** Whether this address opens in the new front, for this browser's person. */
export const opensNext = (to: string) => remembersNext() && inNext(pathOf(landingOf(to)));

export function navigate(to: string, replace = false) {
  const path = landingOf(to);
  // Whoever has the new front is in today's app only for what the new one doesn't draw: a way back into it loads the page.
  if (opensNext(to)) return loadPage(path, replace);
  noteNotOffered(to, path);
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, behavior: 'instant' });
}
export function landingOf(to: string): string {
  return betaShownHref(to, undefined, betaMoveHidden);
}
const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};
export function useLocation() {
  return useSyncExternalStore(subscribe, () => location.pathname + location.search);
}

const subscribeReturnLocation = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
  };
};
export function currentReturnLocation() {
  return location.pathname + location.search + location.hash;
}
export function useReturnLocation() {
  return useSyncExternalStore(subscribeReturnLocation, currentReturnLocation);
}

export function leaveTo(href: string) {
  location.assign(landingOf(href));
}
