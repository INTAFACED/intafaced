/** What the screen reads from a night that runs. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Night, Shown } from '../../night';
import type { Answer } from '../../night/answer';
import { WORDS } from '../../night/say';

/** One part of it. Whoever reads a part is drawn again only when that part has changed. */
export const useShown = <K extends keyof Shown>(night: Night, part: K): Shown[K] =>
  useSyncExternalStore(night.onChange, () => night.read()[part]);

/** So long after the last look nobody says yes any more: this computer slept, or something broke. */
const NO_LOOK = 75_000;
/** The answer as it may stand on the screen now. */
export function useAnswer(night: Night): Answer | null {
  const answer = useShown(night, 'answer');
  const [old, setOld] = useState(false);
  useEffect(() => {
    const look = (): void => {
      const { seen } = night.read();
      setOld(seen !== null && Date.now() - seen > NO_LOOK);
    };
    look();
    const every = setInterval(look, 1_000);
    return () => clearInterval(every);
  }, [night]);
  if (answer === null || !old || answer.is === 'cant tell') return answer;
  const line = 'My last look is too old.';
  return {
    ...answer,
    is: 'cant tell',
    words: WORDS.answer['cant tell'],
    line,
    offer: null,
    wait: null,
    rings: null,
    doubts: [{ id: 'stale', what: 'old', words: line, todo: 'Check the account on Hyperliquid.', market: null }],
  };
}

export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const every = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(every);
  }, []);
  return now;
}
