import { useEffect, useRef, useState } from 'react';

/**
 * A read made once its `key` has stopped changing for `ms` (garden/no-effect-in-product): a quote or a conversion that
 * follows what the person types. It is `'loading'` from the moment the key changes until the answer for that key lands,
 * and `null` while the key is `null` (nothing to read). A new key cancels the read in flight; an answer for an older key
 * is never shown, even when the key comes back to it. The latest `read` runs, so a room passes a fresh closure every
 * render.
 */
export function useSettledRead<T>(key: string | null, ms: number, read: (signal: AbortSignal) => Promise<T>): T | 'loading' | null {
  const [answer, setAnswer] = useState<{ asked: object; value: T } | null>(null);
  const latest = useRef(read);
  latest.current = read;
  const asked = useRef<{ key: string | null; ask: object }>({ key, ask: {} });
  if (asked.current.key !== key) asked.current = { key, ask: {} };
  const ask = asked.current.ask;
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void latest.current(controller.signal).then((value) => {
        if (!controller.signal.aborted) setAnswer({ asked: ask, value });
      });
    }, ms);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, ms, ask]);
  if (key === null) return null;
  return answer && answer.asked === ask ? answer.value : 'loading';
}
