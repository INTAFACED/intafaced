import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, type Shown } from '../answer';

/** An answer left open must not grow old. */
const EVERY = 60_000;

/** The answer now, and again every minute as long as it is on the screen. `opened`: a person asked for it, and it didn't come by itself. */
export function useAnswer(opened: boolean): { shown: Shown | null; loading: boolean; again(): Promise<void> } {
  const [shown, show] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const newest = useRef(0);
  const next = useRef<NodeJS.Timeout>(undefined);
  const look = useCallback(async (byPerson: boolean): Promise<void> => {
    const mine = ++newest.current;
    clearTimeout(next.current);
    setLoading(true);
    const answer = await ask(byPerson);
    // The address may have changed in between: only the last question gets to answer.
    if (mine !== newest.current) return;
    show(answer);
    setLoading(answer.is === 'wait');
    next.current = setTimeout(() => void look(false), answer.is === 'wait' ? Math.max(1_000, answer.until - Date.now()) : EVERY);
  }, []);
  useEffect(() => {
    void look(opened);
    return () => {
      newest.current += 1;
      clearTimeout(next.current);
    };
  }, [look, opened]);
  return { shown, loading, again: useCallback(() => look(true), [look]) };
}
