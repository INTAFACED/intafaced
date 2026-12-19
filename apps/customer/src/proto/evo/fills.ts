import { useEffect, useState } from 'react';

export type Fill = {
  fillId: string;
  symbol: string;
  side: 'buy' | 'sell';
  price: string;
  amount: string;
  role: string;
  venueFee: string;
  filledAt: string;
};
let cache: Fill[] | null = null;
let wait: Promise<Fill[]> | null = null;

/** The demo account's fills, read once from the demo venue. */
export function useFills(): Fill[] | null {
  const [fills, setFills] = useState(cache);
  useEffect(() => {
    if (cache) return;
    wait ??= fetch('/api/v1/venue/fills')
      .then((r) => r.json() as Promise<{ value: Fill[] }>)
      .then((j) => (cache = j.value ?? []))
      .catch(() => (cache = []));
    void wait.then(setFills);
  }, []);
  return fills;
}
