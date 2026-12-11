import { useSyncExternalStore } from 'react';

let pausedAt: number | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export const markOrdersPaused = (): void => {
  pausedAt = Date.now();
  emit();
};
export const clearOrdersPaused = (): void => {
  if (pausedAt === null) return;
  pausedAt = null;
  emit();
};
export const useOrdersPaused = (): boolean =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => pausedAt !== null,
  );
