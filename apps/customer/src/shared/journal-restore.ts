/**
 * A device's recovery journal brought up to date when a room arrives (garden/no-effect-in-product): `journal.restore(key)`
 * runs once for each new journal and key (a null journal restores nothing), and the room draws again when it has
 * finished, to read what the journal holds now. A restore that ends after the room has gone or moved to another key
 * draws nothing. Reading a journal migrates an old one in place; nothing is sent anywhere. Knows no screen.
 */
import { useEffect, useReducer } from 'react';

export function useJournalRestore(journal: { restore: (key: string) => Promise<unknown> } | null, key: string): void {
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!journal) return;
    let current = true;
    void journal.restore(key).then(() => {
      if (current) drawAgain();
    });
    return () => {
      current = false;
    };
  }, [journal, key]);
}
