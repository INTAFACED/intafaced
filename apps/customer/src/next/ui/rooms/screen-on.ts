/** Keeps the screen on while something has to be read from it: a till that waits, or a code that is shown to one. */
import { useEffect } from 'react';
import { staysFor } from '../../base/renews.ts';

/** A hidden page loses the wake lock. A late grant still belongs to the visit that requested it. */
export function useScreen(active: boolean): void {
  // Such a page also holds the sound that a hand once allowed it.
  useEffect(() => (active ? staysFor(() => true) : undefined), [active]);
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined,
      turn = 0;
    const release = () => {
      turn++;
      void lock?.release().catch(() => {});
      lock = undefined;
    };
    const take = async () => {
      release();
      if (document.hidden) return;
      const mine = turn;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (mine !== turn) await got.release();
        else {
          lock = got;
          got.addEventListener?.('release', () => {
            if (lock === got) lock = undefined;
          });
        }
      } catch {
        // The device may be saving power.
      }
    };
    // A phone that saves power takes it away, or doesn't give it. The next press asks again.
    const press = () => void (lock || take());
    void take();
    document.addEventListener('visibilitychange', take);
    document.addEventListener('click', press);
    return () => {
      document.removeEventListener('visibilitychange', take);
      document.removeEventListener('click', press);
      release();
    };
  }, [active]);
}
