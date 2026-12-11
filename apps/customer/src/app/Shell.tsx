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

/**
 * The rooms whose panels are the desk's flat tiles, as the redesign draws them (issue 14306): Home, Activity, Notifications
 * and More. Their `main` carries the kit's tile mode (`data-panels="tiles"`, packages/ui/src/lit/tokens.ts), which re-values
 * the panel and tile corners and takes the rim off for everything inside, as the desk's tiles have.
 */
function drawsDeskTiles(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  return ['/home', '/more', '/notifications', '/money/activity'].some((room) => pathname === room || pathname.startsWith(room + '/'));
}

/**
 * Sign-out from a frame's account menu. A confirmed sign-out leaves the signed-in rooms for the public home (J-home-ia-07 #4),
 * unless the person has already moved on while the server answered; one the server did not confirm stays here and says so,
 * since its cookie would sign this browser back in.
 */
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

/** The signed-in frame (UI-SPEC 3.1): sticky top bar, content, phone tab bar. New screens render straight into `main`; old views are wrapped in `.legacy-room` by their caller. */
export function Shell({ door, path, children }: { door?: Door; path: string; children: ReactNode }) {
  const { t } = shellCopy.useCopy();
  const { language, hideBalances } = usePreferences();
  const { logoutNote, signOut, retrySignOut } = useSignOut();
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        {/* The app's toast host: useToast() raises here unless a room mounts its own nearer host for its own notices:
            Pay for its confirmations (features/pay/screen/index.tsx) and the trading desk for its stacked order notices (PerpsFrame). */}
        <ToastProvider closeLabel={t('Dismiss')}>
          <AlertPopups />
          <div className={isMerchantArea(path) ? 'if-app pfo-app' : 'if-app'}>
            <a href="#main" className="skip-link">
              {t('Skip to content')}
            </a>
            <TopBar door={door} path={path} onSignOut={signOut} />
            <main id="main" tabIndex={-1} data-panels={drawsDeskTiles(path) ? 'tiles' : undefined}>
              {logoutNote === 'not-confirmed' && (
                // The server did not confirm: its cookie still signs this browser in on reload, so do not say "signed out".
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
