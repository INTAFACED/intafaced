import { useState, type ReactNode } from 'react';
import { HideBalancesProvider, ToastProvider, TooltipProvider } from '@intafaced/ui/lit';
import { useSession } from '../features/session/session';
import { usePreferences } from '../shared/preferences';
import type { Door } from './navigation';
import { shellCopy } from './shell-copy';
import { MobileTabs, TopBar } from './TopBar';
import { isMerchantArea } from '../features/pay/portal/chrome/model';
import { SessionNotice } from './SessionNotice';
import { Button } from '../shared/ui';
import { currentReturnLocation, navigate } from './location';
import { AlertPopups } from '../features/notifications/screen/AlertPopups';

function drawsDeskTiles(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  return ['/home', '/more', '/notifications', '/money/activity'].some((room) => pathname === room || pathname.startsWith(room + '/'));
}

export function useSignOut() {
  const { logout, retryLogout } = useSession();
  const [logoutNote, setLogoutNote] = useState<'not-confirmed' | null>(null);
  const afterSignOut = (from: string) => (result: { ok: boolean }) => {
    if (!result.ok) setLogoutNote('not-confirmed');
    else if (currentReturnLocation() === from) navigate('/', true);
  };
  return {
    logoutNote,
    signOut: () => void logout().then(afterSignOut(currentReturnLocation())),
    retrySignOut: () => void retryLogout().then(afterSignOut(currentReturnLocation())),
  };
}

export function Shell({ door, path, children }: { door?: Door; path: string; children: ReactNode }) {
  const { t } = shellCopy.useCopy();
  const { language, hideBalances } = usePreferences();
  const { logoutNote, signOut, retrySignOut } = useSignOut();
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <ToastProvider closeLabel={t('Dismiss')}>
          <AlertPopups />
          <div className={isMerchantArea(path) ? 'if-app pfo-app' : 'if-app'}>
            <a href="#main" className="skip-link">
              {t('Skip to content')}
            </a>
            <TopBar door={door} path={path} onSignOut={signOut} />
            <main id="main" tabIndex={-1} data-panels={drawsDeskTiles(path) ? 'tiles' : undefined}>
              {logoutNote === 'not-confirmed' && (
                <p className="tb-note" role="status">
                  {t('Not signed out yet. Reloading would sign you back in.')}{' '}
                  <Button variant="secondary" onClick={retrySignOut}>
                    {t('Retry')}
                  </Button>
                </p>
              )}
              <SessionNotice />
              {children}
            </main>
            {!isMerchantArea(path) && <MobileTabs door={door} language={language} />}
          </div>
        </ToastProvider>
      </TooltipProvider>
    </HideBalancesProvider>
  );
}
