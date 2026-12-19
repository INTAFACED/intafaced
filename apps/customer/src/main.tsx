import './app/desk-early';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider } from './features/session/session';
import { EmbeddedWalletAnnouncer } from './features/protocol';
import './shared/styles.css';
import './app/redesign.css';
import './app/lit-look-styles';
import './app/app-boot-styles';
import { App } from './app/App';
import { LitLookRoot, applyLookSurfaces } from './app/LitLookRoot';
import { keepProductOnRoot } from './shared/product';
import { currentPreferences } from './shared/preferences';
import { loadCopyLanguage } from './shared/i18n';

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
      void import('./app/embedded-wallet-boot')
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

applyLookSurfaces();
keepProductOnRoot();
listenSessionKeyAsks();
const element = document.getElementById('root');
if (!element) throw new Error('Customer root element is missing');
void Promise.resolve()
  .then(() => loadCopyLanguage(currentPreferences().language))
  .finally(() =>
    createRoot(element).render(
      <StrictMode>
        <LitLookRoot />
        <SessionProvider>
          <EmbeddedWalletAnnouncer />
          <App />
        </SessionProvider>
      </StrictMode>,
    ),
  );
