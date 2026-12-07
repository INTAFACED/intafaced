/**
 * A journal kept in the browser's storage (minimal-original-journal), kept in step with the room that shows it
 * (garden/no-effect-in-product): after each commit that brings a new journal (the first included), before paint,
 * `onOpen` reads it; while a journal is open, a `storage` event from another tab for its key (or a cleared storage)
 * calls `onStored`. Callbacks are read fresh each time, so a room passes new closures every render.
 */
import { useLayoutEffect, useRef } from 'react';

export function useStoredJournal<J extends object>(
  journal: J | null,
  key: string | null,
  onOpen: (journal: J) => void,
  onStored: () => void,
): void {
  const latest = useRef({ onOpen, onStored, key });
  latest.current = { onOpen, onStored, key };
  useLayoutEffect(() => {
    function storage(event: StorageEvent) {
      const watched = latest.current.key;
      if (watched === null || (event.key !== null && event.key !== watched)) return;
      latest.current.onStored();
    }
    window.addEventListener('storage', storage);
    return () => window.removeEventListener('storage', storage);
  }, []);
  useLayoutEffect(() => {
    if (journal) latest.current.onOpen(journal);
  }, [journal]);
}
