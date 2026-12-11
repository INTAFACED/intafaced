import { useEffect, useRef } from 'react';

export function useIntersecting(
  find: () => Element | null,
  active: boolean,
  rootMargin: string,
  onChange: (inView: boolean) => void,
): void {
  const latest = useRef({ find, onChange });
  latest.current = { find, onChange };
  useEffect(() => {
    const target = latest.current.find();
    if (!active || !target || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((entries) => latest.current.onChange(entries.some((entry) => entry.isIntersecting)), {
      rootMargin,
    });
    watch.observe(target);
    return () => watch.disconnect();
  }, [active, rootMargin]);
}
