import { useEffect, useRef, type RefObject } from 'react';

export function useInView(ref: RefObject<Element | null>, onChange: (seen: boolean) => void, threshold = 0): void {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => latest.current(entries.some((entry) => entry.isIntersecting)), { threshold });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, threshold]);
}
