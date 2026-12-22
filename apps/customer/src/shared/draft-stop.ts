import { useEffect, useSyncExternalStore } from 'react';

type TypedIn = 'search' | 'ticket';

const typed = new Map<TypedIn, { symbol: string; price: string }>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useStopTyped(where: TypedIn, symbol: string | null, price: string | null): void {
  useEffect(() => {
    if (symbol === null || price === null) return;
    typed.set(where, { symbol, price });
    tell();
    return () => {
      typed.delete(where);
      tell();
    };
  }, [where, symbol, price]);
}

function draftOn(symbol: string): string | null {
  const draft = typed.get('search') ?? typed.get('ticket');
  return draft?.symbol === symbol ? draft.price : null;
}

export const useDraftStop = (symbol: string): string | null =>
  useSyncExternalStore(
    subscribe,
    () => draftOn(symbol),
    () => null,
  );
