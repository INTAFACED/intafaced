import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useLifetime(onLeave?: () => void, key?: unknown): RefObject<boolean> {
  const alive = useRef(true);
  const leave = useRef(onLeave);
  useLayoutEffect(() => {
    leave.current = onLeave;
  });
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      leave.current?.();
    };
  }, [key]);
  return alive;
}
