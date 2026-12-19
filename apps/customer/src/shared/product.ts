import { useSyncExternalStore } from 'react';
import { barSlotsNow, watchBarSlots } from './bar-slots';

export type Product = 'desk' | 'desktop' | 'phone';

const desktop = () => window.matchMedia('(min-width: 1024px)');

const productNow = (): Product => (barSlotsNow() ? 'desk' : desktop().matches ? 'desktop' : 'phone');

function watchProduct(changed: () => void): () => void {
  const width = desktop();
  width.addEventListener('change', changed);
  const stopSlots = watchBarSlots(changed);
  return () => {
    width.removeEventListener('change', changed);
    stopSlots();
  };
}

export const useProduct = (): Product => useSyncExternalStore(watchProduct, productNow, () => 'phone');

const wornNow = (): Product => (desktop().matches ? productNow() : 'phone');

export function keepProductOnRoot(): () => void {
  const mark = () => document.documentElement.setAttribute('data-product', wornNow());
  mark();
  return watchProduct(mark);
}
