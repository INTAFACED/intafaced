/**
 * The first price a desk shows. On a phone the desk draws the tab on show first and the parts in its
 * other tabs once a chart's legend shows a price, so their work never stands between the opener and the price. A page
 * whose chart shows no price lets them draw after LATEST_MS. Under test every part draws at once, as before.
 */
import { useSyncExternalStore } from 'react';

const LATEST_MS = 10_000;
let shown = import.meta.env.MODE === 'test';
const told = new Set<() => void>();
let latest: ReturnType<typeof setTimeout> | null = null;

/** A chart's legend shows a price: whatever waits for the first one goes now. */
export function markPriceShown(): void {
  if (shown) return;
  shown = true;
  if (latest !== null) clearTimeout(latest);
  told.forEach((tell) => tell());
}

function subscribe(tell: () => void): () => void {
  told.add(tell);
  if (!shown && latest === null) latest = setTimeout(markPriceShown, LATEST_MS);
  return () => {
    told.delete(tell);
  };
}

const read = () => shown;

/** Whether a price has been shown on this page yet (or LATEST_MS passed waiting for one). */
export function usePriceShown(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}
