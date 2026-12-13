import { useLayoutEffect, useRef } from 'react';

export function useLeave(onLeave: () => void): void {
  const latest = useRef(onLeave);
  latest.current = onLeave;
  useLayoutEffect(() => () => latest.current(), []);
}
