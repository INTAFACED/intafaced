import { useEffect, useRef } from 'react';

const HARNESS_USER_ID = '00000000-0000-4000-8000-000000000001';

export type HarnessSession = { accessToken: string; expiresAt: string; userId: string };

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
