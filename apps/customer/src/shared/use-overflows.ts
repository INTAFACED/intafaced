import { useEffect, useState, type RefObject } from 'react';
import { observeResize } from './outside';

export function useOverflows(region: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, key: unknown): boolean {
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const box = region.current;
    const inner = content.current;
    if (!box || !inner) return;
    const measure = () => setOverflows(box.scrollWidth > box.clientWidth);
    const stop = observeResize([box, inner], measure);
    box.scrollLeft = 0;
    measure();
    return stop;
  }, [region, content, key]);
  return overflows;
}
