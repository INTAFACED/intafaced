import '../../../../shared/styles.css';
import '../../../../app/public-styles';
import '../../../../app/redesign.css';
import '../../../../app/lit-look-styles';
import './harness-tokens.css';
import { StrictMode, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HideBalancesProvider, ToastProvider, TooltipProvider } from '@intafaced/ui/lit';
import { SessionProvider, useSession } from '../../../session';
import { usePreferences } from '../../../../shared/preferences';
import { useHarnessSignIn } from '../../../../shared/harness-sign-in';
import { TopBar } from '../../../../app/TopBar';
import Coin from '../index';

function SignedIn({ children }: { children: ReactNode }) {
  const { session, commit } = useSession();
  const signedOut = new URLSearchParams(location.search).has('signedout');
  useHarnessSignIn(commit, signedOut);
  return session || signedOut ? <>{children}</> : null;
}

const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};
const where = () => location.pathname + location.search;

function Page() {
  const { hideBalances } = usePreferences();
  const here = useSyncExternalStore(subscribe, where);
  const path = here.split('?')[0]!;
  const asset = /^\/coin\/([^/]+)/.exec(path)?.[1];
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <ToastProvider closeLabel="Dismiss">
          <div className="if-app">
            <TopBar door="Trade" path={path} onSignOut={() => undefined} />
            <main id="main">
              {asset !== undefined ? (
                <Coin path={path} search={here.slice(path.length)} params={{ asset: decodeURIComponent(asset) }} />
              ) : (
                <p data-testid="elsewhere" style={{ padding: 24 }}>
                  Harness stand-in for {path}
                </p>
              )}
            </main>
          </div>
        </ToastProvider>
      </TooltipProvider>
    </HideBalancesProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <SignedIn>
        <Page />
      </SignedIn>
    </SessionProvider>
  </StrictMode>,
);
