import type { ReactNode } from 'react';
import { Button, EmptyState } from '../shared/ui';
import { safeReturnTo } from './navigation';
import { useReturnLocation, currentReturnLocation } from './location';
import { appCopy } from './app-copy';

function RoomSignIn({ children, returnTo }: { children: ReactNode; returnTo?: string }) {
  const current = useReturnLocation();
  return (
    <a
      className="lt-button lt-button-primary"
      href={`/login?redirect=${encodeURIComponent(safeReturnTo(returnTo ?? current))}`}
      onClick={(event) => {
        event.currentTarget.href = `/login?redirect=${encodeURIComponent(safeReturnTo(returnTo ?? currentReturnLocation()))}`;
      }}
    >
      {children}
    </a>
  );
}

export function SignInPanel({ children, returnTo }: { children?: ReactNode; returnTo?: string }) {
  const { t } = appCopy.useCopy();
  return (
    <EmptyState title={t('Sign in to continue')} action={<RoomSignIn returnTo={returnTo}>{t('Sign in')}</RoomSignIn>}>
      {children ?? t('Your account context is needed before this room can show private information.')}
    </EmptyState>
  );
}

export function SessionRetryPanel({ retry }: { retry: () => void }) {
  const { t } = appCopy.useCopy();
  return (
    <EmptyState title={t('We could not check your sign-in')} action={<Button onClick={retry}>{t('Retry')}</Button>}>
      {t('The account service did not answer. Your sign-in is not lost; try again.')}
    </EmptyState>
  );
}
