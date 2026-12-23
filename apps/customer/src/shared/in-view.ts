import { useEffect, useRef, type RefObject } from 'react';

type Callback = (seen: boolean) => void;
interface SharedObserver {
  readonly ctor: typeof IntersectionObserver;
  readonly observer: IntersectionObserver;
  readonly listeners: Map<Element, Set<Callback>>;
}

const pool = new Map<number, SharedObserver>();

function watchInView(node: Element, threshold: number, onChange: Callback): () => void {
  const ctor = IntersectionObserver;
  if (typeof ctor.prototype?.unobserve !== 'function') {
    const observer = new ctor((entries) => onChange(entries.some((entry) => entry.isIntersecting)), { threshold });
    observer.observe(node);
    return () => observer.disconnect();
  }
  let shared = pool.get(threshold);
  if (!shared || shared.ctor !== ctor) {
    const listeners = new Map<Element, Set<Callback>>();
    const observer = new ctor(
      (entries) => {
        for (const entry of entries) {
          const set = listeners.get(entry.target);
          if (!set) continue;
          for (const cb of set) cb(entry.isIntersecting);
        }
      },
      { threshold },
    );
    shared = { ctor, observer, listeners };
    pool.set(threshold, shared);
  }
  const own = shared;
  let set = own.listeners.get(node);
  if (!set) {
    set = new Set();
    own.listeners.set(node, set);
    own.observer.observe(node);
  }
  set.add(onChange);
  return () => {
    set.delete(onChange);
    if (set.size > 0) return;
    own.listeners.delete(node);
    own.observer.unobserve(node);
    if (own.listeners.size === 0) {
      own.observer.disconnect();
      if (pool.get(threshold) === own) pool.delete(threshold);
    }
  };
}

export function useInView(ref: RefObject<Element | null>, onChange: (seen: boolean) => void, threshold = 0): void {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    return watchInView(node, threshold, (seen) => latest.current(seen));
  }, [ref, threshold]);
}
