import { useCallback, useState } from 'react';

/**
 * A desk popover's way out: what it showed stays drawn, marked `data-leaving` and inert, until the motion its
 * stylesheet plays on that mark has finished, then it goes. `now` is what is open (null when closed); `shown` is that, or
 * what was open while it leaves. Only the marked element's own finite motions are waited for, never a spinner inside
 * it. Where no motion runs (reduced motion, or a page with no stylesheet) it goes at once.
 * `now` keeps its identity while it stays open (a state or memo), or each render would draw it anew.
 * `onShow` runs when an open popover's element is attached, as a ref of its own would.
 */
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
