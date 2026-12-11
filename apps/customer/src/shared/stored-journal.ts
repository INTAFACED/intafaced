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
