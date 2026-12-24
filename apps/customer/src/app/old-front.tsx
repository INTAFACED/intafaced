import './desk-early';
import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider, useSession } from '../features/session/session';
import { mindingTheOuterLogin } from '../features/session/outer-login-over';
import { createSessionController, createSessionRefresher } from '../features/session/session-restore';
import { lazyPart, STAY_ON_PAGE } from '../shared/lazy-room';
import '../shared/styles.css';
import './redesign.css';
import './lit-look-styles';
import './app-boot-styles';
import { App } from './App';
import { LitLookRoot, applyLookSurfaces } from './LitLookRoot';
import { currentPreferences } from '../shared/preferences';
import { loadCopyLanguage } from '../shared/i18n';
import { SHARED_TRADE_PAGE, watchSharedTrades } from '../shared/shared-trade';
import { DESK_PATHS } from './desk-paths';

/**
 * An iPhone enlarges the page when a field with letters under 16 px is touched, such as the ones to sign in, and leaves it enlarged afterwards, also on
 * the pages that follow. With this limit it doesn't; two fingers still enlarge the page there, because Safari keeps the limit out of their way. Browsers
 * where the limit would hold back two fingers never get it.
 */
function keepSizeOnIphone(): void {
  if (typeof CSS === 'undefined' || !CSS.supports('-webkit-touch-callout', 'none')) return;
  const page = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  if (page && !page.content.includes('maximum-scale')) page.content += ', maximum-scale=1';
}

function listenSessionKeyAsks(): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('intafaced.venue-session-key');
    let heard: ((event: { data: unknown }) => void) | null = null;
    let loading = false;
    const queued: unknown[] = [];
    const wrapped = {
      postMessage: (message: unknown) => channel.postMessage(message),
      close: () => channel.close(),
      get onmessage() {
        return heard;
      },
      set onmessage(handler: ((event: { data: unknown }) => void) | null) {
        heard = handler;
        channel.onmessage = handler ? (event) => handler({ data: event.data }) : null;
      },
    };
    channel.onmessage = (event) => {
      queued.push(event.data);
      if (loading) return;
      loading = true;
      void import('./embedded-wallet-boot')
        .then((m) => {
          m.answerSessionKeyAsks({ open: () => wrapped });
          for (const data of queued.splice(0)) heard?.({ data });
        })
        .catch(() => {
          loading = false;
        });
    };
  } catch {}
}

const LazyEmbeddedWalletAnnouncer = lazyPart(
  () => import('../features/protocol/embedded-wallet/EmbeddedWalletAnnouncer').then((m) => ({ default: m.EmbeddedWalletAnnouncer })),
  STAY_ON_PAGE,
);

function SignedInWalletAnnouncer() {
  const { userId } = useSession();
  if (!userId) return null;
  return (
    <Suspense fallback={null}>
      <LazyEmbeddedWalletAnnouncer />
    </Suspense>
  );
}

keepSizeOnIphone();
// Here only the desk shows a shared trade, and the new front makes links to its Home. So whoever opens one of those gets the desk.
watchSharedTrades((first) => {
  if (DESK_PATHS.has(location.pathname)) return;
  if (first) history.replaceState(history.state, '', SHARED_TRADE_PAGE);
  else location.assign(SHARED_TRADE_PAGE);
});
applyLookSurfaces();
listenSessionKeyAsks();
const bootSession = createSessionController({ refresher: mindingTheOuterLogin(createSessionRefresher()) });
void bootSession.start();
const element = document.getElementById('root');
if (!element) throw new Error('Customer root element is missing');
void Promise.resolve()
  .then(() => loadCopyLanguage(currentPreferences().language))
  .finally(() =>
    createRoot(element).render(
      <StrictMode>
        <LitLookRoot />
        <SessionProvider controller={bootSession}>
          <SignedInWalletAnnouncer />
          <App />
        </SessionProvider>
      </StrictMode>,
    ),
  );
