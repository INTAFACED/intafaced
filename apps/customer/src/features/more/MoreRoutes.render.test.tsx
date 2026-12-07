import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.stubGlobal('location', new URL('https://app.example.com/'));
// A room may tidy its own address while it renders; on the server there is no history to tidy.
vi.stubGlobal('history', { state: null, replaceState: () => undefined, pushState: () => undefined });
// The rooms render as a signed-out visitor (the app holds every room until the boot refresh answers, #8658), so a private
// section draws the sign-in panel, whose return link reads the address through a browser store; on the server it is `/`.
vi.mock('../../app/location', async (original) => {
  const real = await original<typeof import('../../app/location')>();
  return { ...real, useReturnLocation: () => '/', currentReturnLocation: () => '/' };
});

import { SessionProvider } from '../session';
import { MoreRoutes } from './MoreRoutes';

const page = (path: string) =>
  renderToString(
    <SessionProvider>
      <MoreRoutes path={path} />
    </SessionProvider>,
  );

describe('More room sections and records (MC-order-01)', () => {
  it('labels every room of the set simulated under ?simulated=true, with a way to the live room', () => {
    for (const path of ['/predict', '/market', '/launch', '/token/governance', '/mining', '/blueprint', '/mining/workers']) {
      const html = page(`${path}?simulated=true&tab=x`);
      expect(html, path).toContain('data-paper="simulated"');
      expect(html, path).toContain('Simulated view');
      expect(html, path).toContain(`href="${path}?tab=x"`);
    }
  });
});
