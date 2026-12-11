import { useEffect, useRef } from 'react';

export function useLiveMarketWatch(start: () => () => void, key: string): void {
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => latest.current(), [key]);
}
