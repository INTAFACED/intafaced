import '../../../../shared/styles.css';
import '../../../../app/public-styles';
import '../../../../app/redesign.css';
import '../../../../app/lit-look-styles';
import './harness-tokens.css';
import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider, useSession } from '../../../session';
import { useHarnessSignIn } from '../../../../shared/harness-sign-in';
import { Shell } from '../../../../app/Shell';
import Home from '../index';
import { loadMarketsScreen } from '../../../trade';

const Markets = lazy(loadMarketsScreen);

const screen = new URLSearchParams(location.search).get('screen') === 'trade' ? 'trade' : 'home';

function SignedIn({ children }: { children: ReactNode }) {
  const { session, commit } = useSession();
  useHarnessSignIn(commit);
  return session ? <>{children}</> : null;
}

function Page() {
  return (
    <Shell door={screen === 'trade' ? 'Trade' : 'Home'} path={screen === 'trade' ? '/trade' : '/home'}>
      {screen === 'trade' ? (
        <Suspense fallback={null}>
          <Markets path="/trade" search="" params={{}} />
        </Suspense>
      ) : (
        <Home />
      )}
    </Shell>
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
