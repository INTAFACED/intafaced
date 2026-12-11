import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';

// On a phone the permission table stacks only when each endpoints cell names its column (`data-label`); unlabelled, it
// keeps two columns and squeezes every path into a narrow one ('/api/v1/capabil ities').
describe('the permission table on a phone', () => {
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
