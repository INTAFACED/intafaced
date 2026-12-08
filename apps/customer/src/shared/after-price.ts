import { useEffect } from 'react';

/**
 * The desk's parts beside its price (the ticket, the blotter, the account and contract panels, the panels a layout adds)
 * load once the chart has its first answer. On a phone their code and their first drawing would otherwise stand between
 * the opener and the price: on a cold open as bytes on the link, on a warm one as work while the chart draws (desk bench,
 * project-state#4597: lazy parts without this wait cost about 300 ms of warm reopen).
 *
 * They go at the first of: the chart shows a price, the chart's read settles with none (no trades, refused, failed), the
 * person presses a key or touches the page, or LATEST_MS after this file loaded. Tests never wait.
 */
const LATEST_MS = 10_000;
let release: () => void = () => undefined;
const answered = new Promise<void>((resolve) => {
  release = resolve;
});
if (import.meta.env.MODE === 'test') release();
else {
  setTimeout(() => release(), LATEST_MS);
  if (typeof window !== 'undefined') {
    for (const kind of ['pointerdown', 'keydown'] as const) window.addEventListener(kind, () => release(), { once: true, capture: true });
  }
}

/** A chart says whether it has its answer (a price shown, or its read settled with none); the first time it does, the waiting parts go. */
export function useChartAnswered(answered: boolean): void {
  useEffect(() => {
    if (answered) release();
  }, [answered]);
}

/** A lazy part's load that waits for the chart's first answer. */
export function afterPrice<T>(load: () => Promise<T>): () => Promise<T> {
  return () => answered.then(load);
}
