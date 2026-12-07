// @vitest-environment happy-dom
// Piece 2 of the beta's links (beta-links-parts.tsx): its rooms are drawn in three files, one worker each. The JSX
// runtime is swapped here, in the test file, so it is in place before the app loads.
import { vi } from 'vitest';
import type { JsxRuntime } from '../beta-links';
import { betaLinks } from './beta-links-parts';

vi.mock('react/jsx-runtime', async (original) => (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()));
vi.mock('react/jsx-dev-runtime', async (original) =>
  (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()),
);

betaLinks(2);
