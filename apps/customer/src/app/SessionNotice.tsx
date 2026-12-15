import { lazy, Suspense } from 'react';
import { useSession } from '../features/session/session';

const SessionNoticeApp = lazy(() => import('./SessionNoticeApp'));

export function SessionNotice() {
  const { notice, session } = useSession();
  const shown = session
    ? Boolean(session.subAccountId) || notice === 'subaccount_ended'
    : notice === 'reused' || notice === 'idle' || notice === 'frozen';
  if (!shown) return null;
  return (
    <Suspense fallback={null}>
      <SessionNoticeApp />
    </Suspense>
  );
}
