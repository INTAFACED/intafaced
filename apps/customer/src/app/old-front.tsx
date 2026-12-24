import './desk-early';
import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider, useSession } from '../features/session/session';
import { createSessionController } from '../features/session/session-restore';
import { lazyPart, STAY_ON_PAGE } from '../shared/lazy-room';
import '../shared/styles.css';
import './redesign.css';
import './lit-look-styles';
import './app-boot-styles';
import { App } from './App';
import { LitLookRoot, applyLookSurfaces } from './LitLookRoot';
import { currentPreferences } from '../shared/preferences';
import { loadCopyLanguage } from '../shared/i18n';
import { watchSharedTrades } from '../shared/shared-trade';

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

watchSharedTrades();
applyLookSurfaces();
listenSessionKeyAsks();
const bootSession = createSessionController();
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
