import { useRef, useState } from 'react';
import { wentNowhere, type ApiResult } from './api';
import { useTimeout } from './outside';

const PAUSE_MS = 3_000;
const LISTEN_MS = 60_000;
/** A phone that shows another app and a laptop that sleeps stand still while the minute runs, so a minute alone doesn't end it. */
const AT_LEAST = 5;

/** Nobody answered: a service is down or slow, or the beta is just taking a new version. A no that was said is an answer. */
export const unheard = (answer: ApiResult<unknown> | null): boolean =>
  answer === null || wentNowhere(answer) || (!answer.ok && (answer.reason === 'unreachable' || answer.reason === 'uncertain'));

/**
 * Asks again after a missed answer, for a minute and at least five times, so that one slow moment doesn't put a question to a person. `missed` says whether it
 * will be asked again. `turn` counts the asking, and `onAgain` runs at each.
 */
export function useAskAgain(onAgain?: () => void) {
  const since = useRef<number | null>(null);
  const [misses, setMisses] = useState(0);
  const [turn, setTurn] = useState(0);
  const waits = misses > turn;
  const again = () => {
    setTurn(misses);
    onAgain?.();
  };
  useTimeout(again, waits ? PAUSE_MS : null, misses);
  const missed = () => {
    since.current ??= Date.now();
    if (misses >= AT_LEAST && Date.now() - since.current > LISTEN_MS) return false;
    setMisses((n) => n + 1);
    return true;
  };
  return { turn, waits, missed };
}
