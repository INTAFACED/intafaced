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

applyLookSurfaces();
answerSessionKeyAsks();
const element = document.getElementById('root');
if (!element) throw new Error('Customer root element is missing');
void Promise.resolve()
  .then(() => new Promise((resolve) => setTimeout(resolve, 3000))) // PLANT (project-state#4696): never merge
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
