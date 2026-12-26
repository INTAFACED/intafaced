/**
 * A file of the app that hangs. One that fails is told at once. But a browser's request can also stay open for good, and then the page
 * behind it stayed black without a word: seen on the beta, more than 19 seconds for the desk's own file, while every other one took half a second.
 */
import { useEffect, useState } from 'react';
import { startAgain } from '../../app/stopped';

const WORDS_MS = 4_000;
/** So long without any file of the app. The largest is about 120 KB, so even a line of 6 KB a second has brought one by then. */
const STUCK_MS = 20_000;

/** Starts the page again, once a minute at most, when no file has come for too long. What it returns ends the wait: then nothing happens any more. */
export function whenStuck(step?: () => void): () => void {
  let wanted = true,
    timer: ReturnType<typeof setTimeout>;
  const anew = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void startAgain(() => wanted, step), STUCK_MS);
  };
  // Every file that comes begins the wait anew. The page's own list of them is full after 250 and takes no more, so this listens.
  const files = new PerformanceObserver((list) => {
    if (list.getEntries().some(({ name }) => name.includes('/assets/'))) anew();
  });
  files.observe({ type: 'resource' });
  anew();
  return () => {
    wanted = false;
    clearTimeout(timer);
    files.disconnect();
  };
}

/** Whether to say that the page is still coming. */
export function useLate(missing: boolean, wordsMs = WORDS_MS): boolean {
  const [late, say] = useState(false);
  useEffect(() => {
    if (!missing) return;
    const words = setTimeout(() => say(true), wordsMs),
      end = whenStuck();
    return () => {
      clearTimeout(words);
      end();
      say(false);
    };
  }, [missing, wordsMs]);
  return late && missing;
}
