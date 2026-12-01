/**
 * Whether an element on the page crosses the viewport, kept in step with a room (garden/no-effect-in-product): while
 * `active`, an IntersectionObserver watches the element `find()` returns when the watch starts, and the latest `onChange`
 * hears whether any of it is in view, by `rootMargin`. Nothing is watched with no element or no observer in the browser.
 * Knows no screen.
 */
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
