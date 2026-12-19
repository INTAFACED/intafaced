import { useSyncExternalStore, type ReactNode } from 'react';

export type AppProduct = 'desktop' | 'phone';

const desktop = () => window.matchMedia('(min-width: 1024px)');

export const appProductNow = (): AppProduct => (typeof window === 'undefined' || desktop().matches ? 'desktop' : 'phone');

export function watchAppProduct(changed: () => void): () => void {
  const width = desktop();
  width.addEventListener('change', changed);
  return () => width.removeEventListener('change', changed);
}

/** External: The app a person has in front of them. Each one draws its own tree: nothing of the other is on the page, hidden or not. */
export const useAppProduct = (): AppProduct => useSyncExternalStore(watchAppProduct, appProductNow, appProductNow);

export function OnlyOn({ on, children }: { on: AppProduct; children: ReactNode }) {
  return useAppProduct() === on ? children : null;
}
