import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';

describe('the permission table on a phone', () => {
  beforeEach(() => {
    if (typeof window === 'undefined') vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    else vi.stubGlobal('matchMedia', () => ({ matches: false }));
  });
  afterEach(() => vi.unstubAllGlobals());
  it('labels every endpoints cell, so each scope stacks over its full-width list of routes', () => {
    const page = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/permissions" />
      </SessionProvider>,
    );
    const rows = page.match(/<tr data-scope="[^"]+"[^>]*>[\s\S]*?<\/tr>/g) ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toMatch(/<td[^>]*data-label="Endpoints"/);
  });
});
