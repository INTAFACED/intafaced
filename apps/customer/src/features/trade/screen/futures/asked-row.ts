import { useSyncExternalStore } from 'react';

interface Asked {
  readonly symbol: string;
  met: boolean;
}

let asked: Asked | null = null;
const heard = new Set<() => void>();

function listen(changed: () => void): () => void {
  heard.add(changed);
  return () => heard.delete(changed);
}

export function askForPosition(symbol: string): void {
  asked = { symbol, met: false };
  heard.forEach((changed) => changed());
}

export function useAskedPosition(): Asked | null {
  const now = useSyncExternalStore(
    listen,
    () => asked,
    () => null,
  );
  return now?.met ? null : now;
}
