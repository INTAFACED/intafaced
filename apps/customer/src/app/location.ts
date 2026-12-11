import { useSyncExternalStore } from 'react';
import { betaShownHref } from './beta-volt';
import { betaHidden } from './feature-registry';

export function navigate(to: string, replace = false) {
  const path = landingOf(to);
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, behavior: 'instant' });
}
export function landingOf(to: string): string {
  return betaShownHref(to, undefined, betaHidden);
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
  location.assign(betaShownHref(href, undefined, betaHidden));
}
