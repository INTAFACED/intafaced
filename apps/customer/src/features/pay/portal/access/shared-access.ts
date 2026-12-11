import { useSyncExternalStore } from 'react';
import type { MerchantAccessValue } from './MerchantAccess';

let current: MerchantAccessValue | null = null;
const listeners = new Set<() => void>();

export function publishAccess(value: MerchantAccessValue | null) {
  current = value;
  for (const listener of listeners) listener();
}
export function useSharedAccess(): MerchantAccessValue | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
    () => null,
  );
}
