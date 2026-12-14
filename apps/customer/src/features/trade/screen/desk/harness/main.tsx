import '../../../../../shared/styles.css';
import '../../../../../app/public-styles';
import '../../../../../app/redesign.css';
import '../../../../../app/lit-look-styles';
import '../../../../../shared/harness/harness-tokens.css';
import { Profiler, StrictMode, type MouseEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HideBalancesProvider, TooltipProvider } from '@intafaced/ui/lit';
import { SessionProvider, useSession } from '../../../../session';
import { navigate, useLocation } from '../../../../../app/location';
import { usePreferences } from '../../../../../shared/preferences';
import { useHarnessSignIn } from '../../../../../shared/harness-sign-in';
import Desk from '../index';

const signedOut = new URLSearchParams(location.search).has('signedout');

function SignedIn({ children }: { children: ReactNode }) {
  const { session, commit } = useSession();
  useHarnessSignIn(commit, signedOut);
  return session || signedOut ? <>{children}</> : null;
}

function Page() {
  const { hideBalances } = usePreferences();
  const current = useLocation();
  const path = current.split('?')[0] ?? '/';
  const search = current.slice(path.length);
  const pair = path.startsWith('/trade/spot/') ? decodeURIComponent(path.slice('/trade/spot/'.length)) : 'BTC-USDT';
  const follow = (event: MouseEvent<HTMLElement>) => {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor || event.defaultPrevented || event.button !== 0) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/trade/spot/')) return;
    event.preventDefault();
    navigate(url.pathname + url.search);
  };
  return (
    <HideBalancesProvider hidden={hideBalances}>
      <TooltipProvider>
        <div className="if-app" onClick={follow}>
          <nav data-testid="harness-bar" className="harness-bar" aria-label="Harness stand-in for the top bar">
            <a href="/home">intafaced</a>
            <a href="/home">Home</a>
            <a href="/money">Money</a>
            <a href="/trade/spot/BTC-USDT" aria-current="page">
              Trade
            </a>
            <a href="/pay">Pay</a>
            <a href="/more">More</a>
            <span>harness stand-in for the top bar</span>
          </nav>
          <main id="main">
            <Profiler
              id="desk"
              onRender={(_id, phase, actualDuration) => {
                ((window as unknown as { __commits?: Array<{ phase: string; ms: number }> }).__commits ??= []).push({
                  phase,
                  ms: actualDuration,
                });
              }}
            >
              <Desk path={path} search={search} params={{ pair }} />
            </Profiler>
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
