import { useEffect } from 'react';

/**
 * The desk's parts beside its price (the ticket, the blotter, the panels, the chart's tools) load once the first price is
 * drawn: on a phone their code and their first drawing would otherwise stand between the opener and the price, on a cold
 * open as bytes and on a warm one as work. A page that draws no price lets them go after LATEST_MS. Tests never wait.
 */
const LATEST_MS = 10_000;
let release: () => void = () => undefined;
const shown = new Promise<void>((resolve) => {
  release = resolve;
});
if (import.meta.env.MODE === 'test') release();
else setTimeout(() => release(), LATEST_MS);

/** The chart's legend says whether it shows a price; the first time it does, the deferred parts go. */
export function usePriceShown(priced: boolean): void {
  useEffect(() => {
    if (priced) release();
  }, [priced]);
}

/** A lazy part's load that waits for the first price. */
export function afterPrice<T>(load: () => Promise<T>): () => Promise<T> {
  return () => shown.then(load);
}
