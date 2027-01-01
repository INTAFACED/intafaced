/**
 * The code that answers the first letter and the first opening of Search, run once before anybody needs it.
 */
import { freeMoments } from '../free.ts';

/** So long the page rests before this. */
const RESTED_MS = 1_500;
/**
 * The first letter costs what reads it several times what the next one does, because the browser prepares that code only then. So each part reads one letter
 * before anybody types, in a free moment of its own, and nobody hears what it found: a letter alone is never an order. Twice, because the browser finishes
 * its patterns at the second reading.
 */
export function rehearse(parts: readonly (() => unknown)[]): () => void {
  const over = new AbortController(),
    free = freeMoments(over.signal),
    t = setTimeout(async () => {
      for (const part of [...parts, ...parts]) {
        await free();
        if (over.signal.aborted) return;
        try {
          part();
        } catch {
          // Whoever types these words hears of it where they are read.
        }
      }
      over.abort();
    }, RESTED_MS);
  return () => {
    clearTimeout(t);
    over.abort();
  };
}
