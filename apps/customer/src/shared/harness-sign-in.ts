/**
 * A test harness's fake sign-in kept in step with its page (garden/no-effect-in-product): once the harness is on screen it
 * commits a labelled fake session, a made-up user id and token that are never a real credential, unless the page asked
 * to stay signed out. Every API call a harness makes is answered by its Playwright test; no service is contacted.
 */
import { useEffect, useRef } from 'react';

export const HARNESS_USER_ID = '00000000-0000-4000-8000-000000000001';

export type HarnessSession = { accessToken: string; expiresAt: string; userId: string };

/** Commits the harness session once, after the first render, unless `signedOut`. */
export function useHarnessSignIn(commit: (session: HarnessSession) => void, signedOut = false): void {
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    if (signedOut) return;
    latest.current({
      accessToken: 'harness-token',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      userId: HARNESS_USER_ID,
    });
  }, [signedOut]);
}
