import { useCallback, useState } from 'react';

export function useLeaving<T>(now: T | null, onShow?: (el: HTMLElement) => void) {
  const [last, setLast] = useState<T | null>(now);
  if (now !== null && now !== last) setLast(now);
  const leaving = now === null && last !== null;
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      if (!leaving) return onShow?.(el);
      const gone = () => setLast(null);
      const running = (el.getAnimations?.() ?? []).filter((one) => one.effect?.getComputedTiming().iterations !== Infinity);
      if (running.length === 0) return gone();
      void Promise.all(running.map((one) => one.finished)).then(gone, gone);
    },
    [leaving, onShow],
  );
  return {
    shown: now ?? last,
    leaving,
    ref,
    marks: { 'data-leaving': leaving ? '' : undefined, inert: leaving || undefined },
  };
}

export type Leaving = ReturnType<typeof useLeaving>;
