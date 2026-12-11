import { useEffect, useRef, type RefObject } from 'react';

export function useRoomAbort(): RefObject<AbortController | null> {
  const alive = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    return () => controller.abort();
  }, []);
  return alive;
}
