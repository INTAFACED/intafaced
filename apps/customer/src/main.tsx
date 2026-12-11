import './app/desk-early';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider } from './features/session/session';
import { EmbeddedWalletAnnouncer, answerSessionKeyAsks } from './features/protocol';
import './shared/styles.css';
import './app/redesign.css';
import './app/lit-look-styles';
import { App } from './app/App';
import { LitLookRoot, applyLookSurfaces } from './app/LitLookRoot';
import { currentPreferences } from './shared/preferences';
import { loadCopyLanguage } from './shared/i18n';

// Volt is the only look: index.html's root carries data-look="lit" from the first byte. Before the first paint, so a
// person who chose Solid surfaces never sees a frame of glass.
applyLookSurfaces();
// The person's tabs share one trading session key (the venue keeps one per account): this tab answers the others' asks.
answerSessionKeyAsks();
const element = document.getElementById('root');
if (!element) throw new Error('Customer root element is missing');
// A person who reads another language sees the first page in it: the page waits for that language's text, which comes in
// files beside the scripts (shared/i18n.tsx), and draws in English only where a file fails to arrive. The wait starts once
// this file has run to its end, where the build names this script's own language files.
void Promise.resolve()
  .then(() => loadCopyLanguage(currentPreferences().language))
  .finally(() =>
    createRoot(element).render(
      <StrictMode>
        <LitLookRoot />
        <SessionProvider>
          {/* The person's own embedded wallet, offered to every room that looks for a browser wallet (J-wallet-22). */}
          <EmbeddedWalletAnnouncer />
          <App />
        </SessionProvider>
      </StrictMode>,
    ),
  );
