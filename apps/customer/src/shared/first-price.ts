/**
 * The first price a desk shows. On a phone the desk draws the tab on show first and the parts in its other tabs once a
 * chart's legend has shown a price and the page is idle (at most IDLE_MS later), so their work never stands between the
 * opener and the price, nor between the price and its paint. A page whose chart shows no price lets them draw after
 * LATEST_MS. Under test every part draws at once, as before.
 */
import { useSyncExternalStore } from 'react';

const LATEST_MS = 10_000;
const IDLE_MS = 1_000;
let shown = import.meta.env.MODE === 'test';
let asked = false;
const told = new Set<() => void>();
let latest: ReturnType<typeof setTimeout> | null = null;

function release(): void {
  if (shown) return;
  shown = true;
  if (latest !== null) clearTimeout(latest);
  told.forEach((tell) => tell());
}

/** A chart's legend shows a price: whatever waits for the first one goes once the page is next idle. */
export function markPriceShown(): void {
  if (shown || asked) return;
  asked = true;
  if (typeof requestIdleCallback === 'function') requestIdleCallback(release, { timeout: IDLE_MS });
  else setTimeout(release, IDLE_MS / 2);
}

function subscribe(tell: () => void): () => void {
  told.add(tell);
  if (!shown && latest === null) latest = setTimeout(release, LATEST_MS);
  return () => {
    told.delete(tell);
  };
}

const read = () => shown;

/** Whether a price has been shown on this page yet (or LATEST_MS passed waiting for one). */
export function usePriceShown(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}
