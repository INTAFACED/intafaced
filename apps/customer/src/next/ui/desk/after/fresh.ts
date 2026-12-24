import { useEffect, useRef, useState } from 'react';
import type { Fill } from '../../../plug';
import { useFeed, usePlug } from '../core';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Fills that arrived just now while somebody looked. Never the ones that were there already. */
export function useFresh(): readonly Fill[] {
  const feed = useFeed(usePlug().fills),
    known = useRef<Set<string> | null>(null),
    [fresh, set] = useState<readonly Fill[]>([]);
  useEffect(() => {
    if (feed.is !== 'known') return;
    const was = known.current;
    known.current = new Set(feed.value.map((f) => f.id));
    if (!was || document.hidden || still()) return;
    const news = feed.value.filter((f) => !was.has(f.id) && Date.now() - f.at < 5_000);
    if (news.length) set(news);
  }, [feed]);
  useEffect(() => {
    if (!fresh.length) return;
    const timer = setTimeout(() => set([]), 1_200);
    return () => clearTimeout(timer);
  }, [fresh]);
  return fresh;
}
