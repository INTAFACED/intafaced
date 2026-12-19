import { useSyncExternalStore } from 'react';
import { appProductNow, watchAppProduct, type AppProduct } from '@intafaced/ui/product';
import { barSlotsNow, watchBarSlots } from './bar-slots';

export type Product = 'desk' | AppProduct;

const productNow = (): Product => (barSlotsNow() ? 'desk' : appProductNow());

function watchProduct(changed: () => void): () => void {
  const stopApp = watchAppProduct(changed);
  const stopSlots = watchBarSlots(changed);
  return () => {
    stopApp();
    stopSlots();
  };
}

export const useProduct = (): Product => useSyncExternalStore(watchProduct, productNow, productNow);

const wornNow = (): Product => (appProductNow() === 'phone' ? 'phone' : productNow());

export function keepProductOnRoot(): () => void {
  const mark = () => document.documentElement.setAttribute('data-product', wornNow());
  mark();
  return watchProduct(mark);
}
