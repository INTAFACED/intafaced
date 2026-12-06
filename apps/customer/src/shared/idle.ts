/**
 * The person's activity on the page, kept in step with a room so the room writes no effect of its own
 * (garden/no-effect-in-product): `onIdle` runs once `ms` pass with no pointer press or key press on the window; each press
 * starts the wait again. `null` stops it. The latest `onIdle` runs.
 */
import { useEffect, useRef } from 'react';

const ACTIVITY = ['pointerdown', 'keydown'] as const;

export function useIdleTimeout(ms: number | null, onIdle: () => void): void {
  const latest = useRef(onIdle);
  latest.current = onIdle;
  useEffect(() => {
    if (ms === null || typeof window === 'undefined') return;
    const idle = () => latest.current();
    let timer = setTimeout(idle, ms);
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(idle, ms);
    };
    for (const name of ACTIVITY) window.addEventListener(name, touch);
    return () => {
      clearTimeout(timer);
      for (const name of ACTIVITY) window.removeEventListener(name, touch);
    };
  }, [ms]);
}
