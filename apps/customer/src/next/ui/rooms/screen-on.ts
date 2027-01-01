/** Keeps the screen on while something has to be read from it: a till that waits, or a code that is shown to one. */
import { useEffect } from 'react';

/** A hidden page loses the wake lock. A late grant still belongs to the visit that requested it. */
export function useScreen(active: boolean): void {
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
        else lock = got;
      } catch {
        // The device may be saving power.
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      release();
    };
  }, [active]);
}
