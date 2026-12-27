/**
 * How the line reads a sentence, for whoever offers one to press: only where the line reads it as exactly that does the offer stand there. The reader comes
 * with what the line answers (`useAskedMove` brings it), a moment after the page. Until then this is null, and nobody knows.
 */
import { useSyncExternalStore } from 'react';
import type { formsOf } from './stage-ask.ts';

type Reader = typeof formsOf;
let reader: Reader | null = null;
const heard = new Set<() => void>(),
  read = (): Reader | null => reader,
  watch = (f: () => void): (() => void) => {
    heard.add(f);
    return () => void heard.delete(f);
  };

export function bringReader(it: Reader): void {
  if (reader === it) return;
  reader = it;
  for (const f of heard) f();
}
export const useLineReader = (): Reader | null => useSyncExternalStore(watch, read, read);
