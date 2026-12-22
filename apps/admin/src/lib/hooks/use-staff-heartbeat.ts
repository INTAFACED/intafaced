'use client';
import { useEffect } from 'react';
import { postStaffHeartbeat } from '@/lib/support/browser';

const LONGEST_MS = 60_000;

/** Tells svc-support this person is still here, three times in each automatic-offline window, while the page is open. */
export function useStaffHeartbeat(): void {
  useEffect(() => {
    let everyMs = LONGEST_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let open = true;
    const schedule = () => {
      clearTimeout(timer);
      if (open) timer = setTimeout(beat, everyMs);
    };
    // The next beat is set before this one is answered, so a reply that never comes does not end them.
    async function beat() {
      schedule();
      const windowSeconds = await postStaffHeartbeat();
      if (windowSeconds === undefined) return;
      const next = windowSeconds === null ? LONGEST_MS : Math.min(LONGEST_MS, (windowSeconds * 1000) / 3);
      if (next === everyMs) return;
      everyMs = next;
      schedule();
    }
    // A browser slows the timers of a hidden tab, so coming back to it reports at once.
    const shown = () => {
      if (document.visibilityState === 'visible') void beat();
    };
    void beat();
    document.addEventListener('visibilitychange', shown);
    return () => {
      open = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, []);
}
