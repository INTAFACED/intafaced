import { useEffect, useRef, type RefObject } from 'react';

export interface ChartPart<H, P> {
  draw: (host: H | null, before: P | null) => P | null;
  erase: (drawn: P) => void;
}

export function useChartPart<H, P>(host: H | null, scene: unknown, part: ChartPart<H, P>): RefObject<P | null> {
  const latest = useRef(part);
  latest.current = part;
  const drawn = useRef<P | null>(null);
  useEffect(() => {
    drawn.current = latest.current.draw(host, drawn.current);
  }, [host, scene]);
  useEffect(
    () => () => {
      if (drawn.current !== null) latest.current.erase(drawn.current);
      drawn.current = null;
    },
    [],
  );
  return drawn;
}
