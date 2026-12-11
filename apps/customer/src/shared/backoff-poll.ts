import { useEffect, useRef } from 'react';

export function useBackoffPoll(
  key: string | null,
  check: (signal: AbortSignal) => Promise<void>,
  nextWait: () => number,
  wake?: (now: () => void) => () => void,
): void {
  const latest = useRef({ check, nextWait, wake });
  latest.current = { check, nextWait, wake };
  useEffect(() => {
    if (key === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const loop = async () => {
      await latest.current.check(controller.signal);
      if (controller.signal.aborted) return;
      timer = setTimeout(() => void loop(), latest.current.nextWait());
    };
    void loop();
    const unwake = latest.current.wake?.(() => void latest.current.check(controller.signal));
    return () => {
      controller.abort();
      clearTimeout(timer);
      unwake?.();
    };
  }, [key]);
}
