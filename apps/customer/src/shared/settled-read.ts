import { useEffect, useRef, useState } from 'react';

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
