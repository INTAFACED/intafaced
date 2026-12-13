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
