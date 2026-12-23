import { useEffect, useSyncExternalStore } from 'react';
import type { useToast } from '@intafaced/ui/lit';

type Messages = ReturnType<typeof useToast>;

/** The room on the screen that keeps a pile of messages of its own, at a place where they are in nobody's way. */
let here: Messages | null = null;
const watchers = new Set<() => void>();
const now = (next: Messages | null) => {
  here = next;
  for (const one of watchers) one();
};

/** This room's own pile takes every message while the room is open, also one from outside it: two piles would lie over each other. */
export function useMessagesHere(own: Messages | null): void {
  useEffect(() => {
    if (!own) return;
    now(own);
    return () => {
      if (here === own) now(null);
    };
  }, [own]);
}

const watch = (onChange: () => void) => {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
};
export const useRoomMessages = (): Messages | null =>
  useSyncExternalStore(
    watch,
    () => here,
    () => null,
  );
