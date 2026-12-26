/**
 * A file of the app that hangs. One that fails is told at once. But a browser's request can also stay open for good, and then the page
 * behind it stayed black without a word: seen on the beta, more than 19 seconds for the desk's own file, while every other one took half a second.
 */
import { useEffect, useState } from 'react';
import { stopped } from '../../app/stopped';

const WORDS_MS = 4_000;
/** So long without any file of the app coming: on a thin line they come slowly, but one after the other. */
const STUCK_MS = 10_000;

/** When the last file of the app came, on the page's own clock. */
const lastFile = (): number =>
  performance
    .getEntriesByType('resource')
    .reduce((last, one) => (one.name.includes('/assets/') ? Math.max(last, one.startTime + one.duration) : last), 0);

/** Calls `then` once, when nothing has come for too long. What it returns ends the wait. */
export function whenStuck(then: () => void): () => void {
  const since = performance.now();
  const look = setInterval(() => {
    if (performance.now() - Math.max(since, lastFile()) < STUCK_MS) return;
    clearInterval(look);
    then();
  }, 1_000);
  return () => clearInterval(look);
}

/** Whether to say that the page is still coming. When its files hang, it starts again once by itself. */
export function useLate(missing: boolean): boolean {
  const [late, say] = useState(false);
  useEffect(() => {
    if (!missing) return;
    const words = setTimeout(() => say(true), WORDS_MS);
    const end = whenStuck(() => void stopped(new Error('A file of the app did not come')));
    return () => {
      clearTimeout(words);
      end();
      say(false);
      // It came after all: what said that the page stopped goes.
      document.getElementById('stopped')?.remove();
    };
  }, [missing]);
  return late && missing;
}
