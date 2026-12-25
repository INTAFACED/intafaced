import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, type Shown } from '../answer';

/** An answer left open must not grow old. */
const EVERY = 60_000;

/** The answer now, and again every minute as long as it is on the screen. */
export function useAnswer(): { shown: Shown | null; loading: boolean; again(): Promise<void> } {
  const [shown, show] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const newest = useRef(0);
  const again = useCallback(async () => {
    const mine = ++newest.current;
    setLoading(true);
    const next = await ask();
    // The address may have changed in between: only the last question gets to answer.
    if (mine !== newest.current) return;
    show(next);
    setLoading(false);
  }, []);
  useEffect(() => {
    void again();
    const every = setInterval(() => void again(), EVERY);
    return () => {
      newest.current += 1;
      clearInterval(every);
    };
  }, [again]);
  return { shown, loading, again };
}
