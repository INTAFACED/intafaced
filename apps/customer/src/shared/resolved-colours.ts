import { useLayoutEffect, useRef, useState } from 'react';

export function useResolvedColours<T>(values: readonly string[], read: (resolved: string) => T | null) {
  const probe = useRef<HTMLSpanElement>(null);
  const [colours, setColours] = useState<readonly T[] | null>(null);
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const out: T[] = [];
    for (const v of values) {
      el.style.color = v;
      const got = read(getComputedStyle(el).color);
      if (got === null) return setColours(null);
      out.push(got);
    }
    setColours(out);
  }, [values, read]);
  return { probe, colours };
}
