// @vitest-environment happy-dom
import { vi } from 'vitest';
import type { JsxRuntime } from '../beta-links';
import { betaLinks } from './beta-links-parts';

vi.mock('react/jsx-runtime', async (original) => (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()));
vi.mock('react/jsx-dev-runtime', async (original) =>
  (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()),
);

betaLinks(1);
