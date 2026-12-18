import '../../../../../shared/styles.css';
import '../../../../../app/public-styles';
import '../../../../../app/redesign.css';
import '../../../../../app/lit-look-styles';
import '../../../../../shared/harness/harness-tokens.css';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HideBalancesProvider, TooltipProvider } from '@intafaced/ui/lit';
import { SessionProvider, useSession } from '../../../../session';
import { useHarnessSignIn } from '../../../../../shared/harness-sign-in';
import Markets from '../index';

const signedOut = new URLSearchParams(location.search).has('signedout');

function SignedIn({ children }: { children: ReactNode }) {
  const { session, commit } = useSession();
  useHarnessSignIn(commit, signedOut);
  return session || signedOut ? <>{children}</> : null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <SignedIn>
        <HideBalancesProvider hidden={false}>
          <TooltipProvider>
            <div className="if-app">
              <nav data-testid="harness-bar" className="harness-bar" aria-label="Harness stand-in for the top bar">
                <a href="/home">intafaced</a>
                <a href="/home">Home</a>
                <a href="/money">Money</a>
                <a href="/trade" aria-current="page">
                  Trade
                </a>
                <a href="/pay">Pay</a>
                <a href="/more">More</a>
                <span>harness stand-in for the top bar</span>
              </nav>
              <main id="main">
                <Markets path="/trade" search={location.search} params={{}} />
              </main>
            </div>
          </TooltipProvider>
        </HideBalancesProvider>
      </SignedIn>
    </SessionProvider>
  </StrictMode>,
);
