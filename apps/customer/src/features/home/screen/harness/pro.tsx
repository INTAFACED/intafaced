// Test harness only. Mounts the REAL top bar (with the Simple / Pro switch) over Home, or over the Trade markets
// list with ?screen=trade, signed in as a labelled fake user. Every API call is answered by the Playwright test
// (no service is contacted). The preference decides which Home is drawn, exactly as in the app.
import '../../../../shared/styles.css';
import '../../../../app/public-styles';
import '../../../../app/redesign.css';
import '../../../../app/lit-look-styles';
import './harness-tokens.css';
import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HideBalancesProvider, TooltipProvider } from '@intafaced/ui/lit';
import { SessionProvider, useSession } from '../../../session';
import { usePreferences } from '../../../../shared/preferences';
import { useHarnessSignIn } from '../../../../shared/harness-sign-in';
import { TopBar } from '../../../../app/TopBar';
import Home from '../index';
import { loadMarketsScreen } from '../../../trade';

const Markets = lazy(loadMarketsScreen);

const screen = new URLSearchParams(location.search).get('screen') === 'trade' ? 'trade' : 'home';

// Fake sign-in for the test only: a made-up user id and token, never a real credential.
function SignedIn({ children }: { children: ReactNode }) {
  const { session, commit } = useSession();
  useHarnessSignIn(commit);
  return session ? <>{children}</> : null;
}

function Page() {
  const { hideBalances } = usePreferences();
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <div className="if-app">
          <TopBar door={screen === 'trade' ? 'Trade' : 'Home'} path={screen === 'trade' ? '/trade' : '/home'} onSignOut={() => undefined} />
          <main id="main">
            {screen === 'trade' ? (
              <Suspense fallback={null}>
                <Markets path="/trade" search="" params={{}} />
              </Suspense>
            ) : (
              <Home />
            )}
          </main>
        </div>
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
