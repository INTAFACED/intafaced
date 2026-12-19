import '../../../../shared/styles.css';
import '../../../../app/public-styles';
import '../../../../app/redesign.css';
import '../../../../app/lit-look-styles';
import '../../../../shared/harness/harness-tokens.css';
import { StrictMode, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider, useSession } from '../../../session';
import { useHarnessSignIn } from '../../../../shared/harness-sign-in';
import { Shell } from '../../../../app/Shell';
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
  const here = useSyncExternalStore(subscribe, where);
  const path = here.split('?')[0]!;
  const asset = /^\/coin\/([^/]+)/.exec(path)?.[1];
  return (
    <Shell door="Home" path={path}>
      {asset !== undefined ? (
        <Coin path={path} search={here.slice(path.length)} params={{ asset: decodeURIComponent(asset) }} />
      ) : (
        <p data-testid="elsewhere" style={{ padding: 24 }}>
          Harness stand-in for {path}
        </p>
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
