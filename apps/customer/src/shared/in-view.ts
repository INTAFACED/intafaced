import { useEffect, useRef, type RefObject } from 'react';

/**
 * Whether the element behind `ref` is on screen, kept in step with the browser's IntersectionObserver
 * (garden/no-effect-in-product): `onChange` runs with `true` or `false` each time at least `threshold` of it comes into
 * or goes out of view, while it is mounted. Nothing runs where the browser has no IntersectionObserver. The latest
 * `onChange` runs. Knows no screen.
 */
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
